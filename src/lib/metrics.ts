import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { reportPeriod } from "./period";
import { outcomeLabels, type OutcomeCounts } from "./outcomes";

type Counts = { sent: number; reached: number; opened: number; replied: number };

function rates({ sent, reached, opened, replied }: Counts) {
  const rate = (count: number) => (reached ? ((100 * count) / reached).toFixed(1) + "%" : "—");
  return { sent, reached, opened, replied, openRate: rate(opened), replyRate: rate(replied) };
}
export type CampaignStats = ReturnType<typeof rates>;
export const emptyStats = rates({ sent: 0, reached: 0, opened: 0, replied: 0 });

// Aggregate by lead before counting opens and replies. A person can receive
// multiple messages, appear in several variants, and open more than once.
// The list only needs lifetime totals. Add per-variant groups for a detail page.
export async function campaignStats(campaignId?: string) {
  const rows = await prisma.$queryRaw<(Counts & { cid: string; vid: string | null })[]>`
    WITH contacts AS (
      SELECT "campaignId" AS cid,"leadId" AS lid,
        ${campaignId ? Prisma.sql`"variantId"` : Prisma.sql`NULL::text`} AS vid,
        count(*) FILTER (WHERE type='SENT') AS sent,
        bool_or(type='OPENED') AS opened, bool_or(type='REPLIED') AS replied
      FROM "EmailLog"
      WHERE type IN ('SENT','OPENED','REPLIED')
        ${campaignId ? Prisma.sql`AND "campaignId"=${campaignId}` : Prisma.sql`AND "campaignId" IS NOT NULL`}
      GROUP BY "campaignId","leadId"
        ${campaignId ? Prisma.sql`, ROLLUP("variantId") HAVING GROUPING("variantId")=1 OR "variantId" IS NOT NULL` : Prisma.empty}
    )
    SELECT cid,vid,sum(sent)::int AS sent, count(lid)::int AS reached,
      count(lid) FILTER (WHERE opened)::int AS opened, count(lid) FILTER (WHERE replied)::int AS replied
    FROM contacts WHERE sent>0 GROUP BY cid,vid`;
  const totals = new Map<string, CampaignStats>();
  const variants = new Map<string, CampaignStats>();
  for (const row of rows) {
    if (row.vid) variants.set(row.vid, rates(row));
    else totals.set(row.cid, rates(row));
  }
  return { totals, variants };
}

// A reply belongs to the period when it arrived, even when the original send
// was earlier. Both the report and Unibox use the same set of surviving leads.
export function leadsWithReplies(start: Date, end: Date) {
  return Prisma.sql`l.id IN (
    SELECT "leadId" FROM "EmailLog" WHERE type='REPLIED'
      AND "sentAt">=${start} AND "sentAt"<${end} AND "leadId" IS NOT NULL
  )`;
}

export async function countReplyOutcomes(start: Date, end: Date, campaign?: string) {
  const groups = await prisma.$queryRaw<{ outcome: string | null; count: number }[]>`
    SELECT l.outcome, count(*)::int AS count FROM "Lead" l
    WHERE ${leadsWithReplies(start, end)}
      ${campaign ? Prisma.sql`AND l."campaignId"=${campaign}` : Prisma.empty}
    GROUP BY l.outcome`;
  const counts = Object.fromEntries(Object.keys(outcomeLabels).map((key) => [key, 0])) as OutcomeCounts;
  for (const { outcome, count } of groups) {
    const key = outcome ?? "UNLABELED";
    if (Object.hasOwn(counts, key)) counts[key as keyof OutcomeCounts] = count;
  }
  return counts;
}

export type RoutingDay = { date: string; attempts: number; observed: number };

export async function warmupWeek(workspaceId: string, now = new Date()) {
  const { start, end, days } = reportPeriod("7", now);
  // The event list is capped. Aggregate the entire check cohort by attempt
  // date, including unconfirmed reservations and excluding automatic receipts.
  const rows = await prisma.$queryRaw<RoutingDay[]>`
    SELECT to_char("createdAt",'YYYY-MM-DD') AS date,
      count(*)::int AS attempts, count("receivedAt")::int AS observed
    FROM "WarmupMessage"
    WHERE "workspaceId"=${workspaceId} AND "createdAt">=${start} AND "createdAt"<${end}
      AND "replyToId" IS NULL
    GROUP BY 1`;
  const byDay = new Map(rows.map((r) => [r.date, r]));
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(+start + i * 86400000).toISOString().slice(0, 10);
    return byDay.get(date) ?? { date, attempts: 0, observed: 0 };
  });
}
