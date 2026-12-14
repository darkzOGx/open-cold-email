import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { reportPeriod } from "./period";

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
