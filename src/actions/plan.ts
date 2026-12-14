"use server";

import { previousThreads, needsThread } from "@/lib/campaign-thread";
import { prisma } from "@/lib/prisma";
import { renderCampaignCopy, sampleBytes } from "@/lib/campaign-copy";
import { planCampaign, inspectPlan } from "@/lib/delivery-plan";
import { reviewRows, stepFields } from "@/lib/campaign-review";
import { messageText } from "@/app/campaigns/model";
import { templateFields, leadVariables, fieldValue } from "@/lib/spintax";
import { lockDelivery } from "@/lib/mailboxes";
import { customKey } from "@/components/lead-csv";
import type { Prisma } from "@prisma/client";

export async function deliveryPlan(id: string, filters: { q?: string; state?: string; page?: string }) {
  const campaign = await planCampaign(id);
  if (!campaign) throw new Error("Campaign unavailable.");
  const plan = await inspectPlan(campaign);
  const counts = { eligible: 0, waiting: 0, review: 0 };
  const state = Object.hasOwn(counts, filters.state ?? "") ? filters.state : undefined;
  const q = filters.q?.trim().toLowerCase().slice(0, 254);
  const page = Math.max(1, Number.parseInt(filters.page ?? "1", 10) || 1);
  const size = 25;
  const rows: ReturnType<typeof plan.explain>[] = [];
  let total = 0;
  for await (const row of reviewRows(prisma, campaign)) {
    const detail = plan.explain(row);
    counts[detail.state]++;
    if (state && detail.state !== state) continue;
    if (q && !detail.email.toLowerCase().includes(q)) continue;
    if (total >= size * (page - 1) && rows.length < size) rows.push(detail);
    total++;
  }
  return {
    id,
    name: campaign.name,
    status: campaign.status,
    page,
    pages: Math.ceil(total / size),
    rows,
    counts,
    total,
    open: plan.window?.open,
    next: plan.next,
    senders: plan.senders,
  };
}

const standard = ["firstName", "lastName", "companyName"];

async function recipient(db: Prisma.TransactionClient, workspaceId: string, campaignId: string, id: string) {
  const lead = await db.lead.findUnique({
    where: { id, campaignId, campaign: { workspaceId }, status: { in: ["PENDING", "CONTACTED"] } },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      companyName: true,
      variables: true,
      currentStep: true,
      assignedAccountId: true,
      updatedAt: true,
      campaign: { select: { status: true, updatedAt: true } },
    },
  });
  if (!lead) return null;
  const rows = await db.campaignStep.findMany({
    where: { campaignId, order: { gt: lead.currentStep } },
    orderBy: { order: "asc" },
    include: { variants: { orderBy: { name: "asc" } } },
  });
  if (!rows.length) return null;
  const parent =
    lead.currentStep > 0 && needsThread(rows[0])
      ? (await previousThreads(db, campaignId, [lead])).get(id)
      : undefined;
  const values = leadVariables(lead);
  const names = new Set<string>();
  const steps = rows.map((step) => {
    const versions = step.variants.length ? step.variants : [{ ...step, name: "", weight: 100 }];
    const required = stepFields(step);
    return {
      step: step.order,
      waitDays: step.waitDays,
      required,
      versions: versions.map((version) => {
        for (const name of templateFields((version.subject ?? "") + "\n" + version.body, true))
          names.add(name);
        return {
          name: version.name,
          weight: version.weight,
          subject: version.subject ?? "",
          replySubject:
            step.order > 1 && !version.subject?.trim()
              ? step.order === lead.currentStep + 1
                ? parent?.subject || "Previous message unavailable"
                : "Reply to step " + (step.order - 1)
              : null,
          body: messageText(version.body),
        };
      }),
    };
  });
  const editable = ["DRAFT", "PAUSED"].includes(lead.campaign.status);
  // The UI receives only variables used in remaining messages.
  const fields = Object.fromEntries([...names].map((name) => [name, fieldValue(values, name)]));
  const keys = [...names].filter((name) => standard.includes(name) || customKey(name));
  const revision = lead.updatedAt.toISOString() + "/" + lead.campaign.updatedAt.toISOString();
  return { lead, rows, parent, view: { steps, email: lead.email, revision, editable, fields, keys } };
}

export async function previewLead(campaignId: string, id: string) {
  const { id: workspaceId } = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  return (await recipient(prisma, workspaceId, campaignId, id))?.view ?? null;
}

export async function downloadSample(
  campaignId: string,
  id: string,
  revision: string,
  step: number,
  version: number,
) {
  if (!Number.isInteger(step) || !Number.isInteger(version) || version < 0) return null;
  const { id: workspaceId } = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  const current = await recipient(prisma, workspaceId, campaignId, id);
  if (!current || current.view.revision !== revision) return null;
  const { rows, parent, view } = current;
  const position = rows.findIndex((s) => s.order === step);
  if (position === -1) return null;

  const row = rows[position];
  const selected = (row.variants.length ? row.variants : [row])[version];
  if (!selected || view.steps[position].required.some((key) => !view.fields[key])) return null;
  const copy = renderCampaignCopy(selected, view.fields, { preview: true });
  if (!messageText(copy.body)) return null;
  if (!selected.subject?.trim() && step > 1) {
    // Walk unsent parents using the first listed variant. Only a confirmed
    // send can supply the subject for a step the contact has already passed.
    let subject = parent?.subject;
    for (let i = position - 1; i >= 0; i--) {
      const source = rows[i].variants[0] ?? rows[i];
      if (!source.subject?.trim()) continue;
      if (templateFields(source.subject).some((key) => !view.fields[key])) return null;
      subject = renderCampaignCopy(source, view.fields, { preview: true }).subject;
      break;
    }
    if (!subject?.trim()) return null;
    copy.subject = /^re:/i.test(subject) ? subject : "Re: " + subject;
  }
  return copy.subject.trim() ? sampleBytes(copy) : null;
}

export async function savePersonalization(
  campaignId: string,
  id: string,
  revision: string,
  patch: Record<string, string>,
) {
  const { id: workspaceId } = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  return prisma.$transaction(async (db) => {
    await lockDelivery(db, workspaceId);
    const current = await recipient(db, workspaceId, campaignId, id);
    if (!current || current.view.revision !== revision)
      throw new Error("The contact or campaign has changed.");
    if (!current.view.editable) throw new Error("Pause the campaign before editing a contact.");
    const changes = Object.entries(patch);
    if (
      !changes.length ||
      changes.some(([k, v]) => !current.view.keys.includes(k) || typeof v !== "string" || v.length > 2048)
    )
      throw new Error("Choose a field used in this sequence.");
    const personal: Record<string, string | null> = {};
    const extra: Record<string, string> = {};
    for (const [key, value] of changes) {
      if (standard.includes(key)) personal[key] = value.trim() || null;
      else extra[key] = value.trim();
    }
    const { variables, updatedAt } = current.lead;
    if (
      Object.keys(extra).length &&
      variables !== null &&
      (Array.isArray(variables) || typeof variables !== "object")
    )
      throw new Error("Unexpected legacy field format.");
    const result = await db.lead.updateMany({
      where: { id, campaignId, updatedAt, status: { in: ["PENDING", "CONTACTED"] } },
      data: {
        ...personal,
        ...(Object.keys(extra).length
          ? { variables: { ...((variables ?? {}) as Prisma.JsonObject), ...extra } }
          : {}),
      },
    });
    if (result.count !== 1) throw new Error("The contact has changed.");
    return { saved: true };
  });
}
