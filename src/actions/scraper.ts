"use server";

import { FirecrawlClient, profileUsername, searchError, type ScraperResult } from "@/lib/firecrawl";
import { validEmail } from "@/components/lead-csv";
import { excludedEmails } from "@/lib/suppression";
import { prisma } from "@/lib/prisma";
import { demo } from "@/lib/demo";
import type { Prisma } from "@prisma/client";
import { lockDelivery } from "@/lib/mailboxes";

export async function runScraperAction(formData: FormData) {
  if (demo || process.env.OCE_DEMO === "1") return searchError("Search disabled in demo.");
  const platform = formData.get("platform");
  const provider = formData.get("provider");
  const apiKey = formData.get("apiKey");
  if (platform !== "tiktok" && platform !== "instagram") return searchError("Choose a platform.");
  if (provider !== "firecrawl" && provider !== "local") return searchError("Choose a search provider.");
  if (apiKey != null && (typeof apiKey !== "string" || /\s/.test(apiKey.trim()))) {
    return searchError("Check your Firecrawl API key.");
  }

  const term = formData.get("keywords");
  const keywords = typeof term === "string" ? term.trim().replace(/\s+/g, " ") : "";
  if (keywords.length > 120 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} &,.'’_\-]*$/u.test(keywords))
    return searchError("Enter a name, topic or city using up to 120 characters.");
  const query = "site:" + platform + ".com " + keywords;
  try {
    if (provider === "firecrawl") {
      const client = new FirecrawlClient(apiKey ?? undefined);
      return { ...(await client.searchProfiles(query, platform)), queryUsed: query };
    }
    const { runLocalScraper } = await import("@/lib/local-scraper");
    return { ...(await runLocalScraper(query, platform)), queryUsed: query };
  } catch {
    return searchError("Could not start search. Check the search provider settings.");
  }
}

type ImportResult = { success: false; error: string } | { success: true; imported: number; failed: number };

export async function importLeadsAction(
  leads: ScraperResult[],
  campaignId: string,
  permission: boolean,
): Promise<ImportResult> {
  if (!demo && permission !== true)
    return { success: false, error: "Confirm permission to contact these people." };
  if (!campaignId || typeof campaignId !== "string")
    return { success: false, error: "Choose a draft campaign." };
  if (!Array.isArray(leads) || !leads.length || leads.length > 100) {
    return { success: false, error: "Select up to 100 profiles." };
  }
  const workspace = await prisma.workspace.findFirst({ select: { id: true } });
  if (!workspace) return { success: false, error: "Set up your workspace before importing." };

  const rows: Prisma.LeadCreateManyInput[] = [];
  const seen = new Set<string>();
  for (const lead of leads) {
    if (!lead || typeof lead.email !== "string" || typeof lead.username !== "string") continue;
    const email = lead.email.trim().toLowerCase();
    if (!validEmail(email) || seen.has(email)) continue;
    if (lead.platform !== "tiktok" && lead.platform !== "instagram") continue;
    if (!/^[\w.]{1,100}$/.test(lead.username)) continue;
    if (!(demo && lead.url === "") && profileUsername(lead.url, lead.platform) !== lead.username) continue;
    seen.add(email);
    rows.push({
      campaignId,
      email,
      firstName: lead.username,
      variables: {
        platform: lead.platform,
        profileUrl: lead.url,
        scrapedTitle: typeof lead.title === "string" ? lead.title.slice(0, 512) : "",
        scrapedDescription: typeof lead.description === "string" ? lead.description.slice(0, 2048) : "",
        username: lead.username,
      },
    });
  }
  if (!rows.length) return { success: false, error: "No valid profiles selected." };

  return prisma.$transaction(
    async (db): Promise<ImportResult> => {
      await lockDelivery(db, workspace.id);
      const target = await db.campaign.findFirst({
        where: { id: campaignId, workspaceId: workspace.id, status: "DRAFT" },
        select: { id: true },
      });
      if (!target) return { success: false, error: "Choose an available draft campaign." };
      const excluded = await excludedEmails(db, workspace.id, [...seen], campaignId);
      const data = rows.filter((row) => !excluded.has(row.email));
      const imported = data.length ? (await db.lead.createMany({ data, skipDuplicates: true })).count : 0;
      return { success: true, imported, failed: leads.length - imported };
    },
    { isolationLevel: "Serializable" },
  );
}
