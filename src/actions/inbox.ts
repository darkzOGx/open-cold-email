"use server";

import { Prisma } from "@prisma/client";
import { demo } from "@/lib/demo";
import { prisma } from "@/lib/prisma";
import { excludedEmails, suppressionReason } from "@/lib/suppression";
import { generateAIResponse } from "@/lib/reply-guy";
import { leadsWithReplies } from "@/lib/metrics";
import { reportPeriod } from "@/lib/period";
import { outcomes, type InboxFilters } from "@/lib/outcomes";

type Row = {
  id: string;
  incomingId: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  companyName: string | null;
  status: string;
  lastReadAt: Date | null;
  subject: string | null;
  preview: string | null;
  sentAt: Date;
  mailbox: string;
  disconnected: boolean;
  outreachEnabled: boolean;
  syncFailed: boolean;
  automatic: boolean;
  campaign: string;
  outcome: string | null;
  remindAt: Date | null;
  clicks: number;
  opens: number;
  total: number;
};

export async function getInboxPage(params: InboxFilters = {}) {
  const size = 40;
  const { id: workspaceId, deliveryPaused } = await prisma.workspace.findFirstOrThrow({
    select: { id: true, deliveryPaused: true },
  });
  const conditions = [Prisma.sql`c."workspaceId"=${workspaceId}`];
  if (params.lead) conditions.push(Prisma.sql`l.id=${params.lead}`);
  if (params.tab === "Unread")
    conditions.push(Prisma.sql`(l."lastReadAt" IS NULL OR l."lastReadAt"<r."sentAt")`);
  if (params.tab === "Resolved") conditions.push(Prisma.sql`l.status='COMPLETED'`);
  if (params.tab === "Due") conditions.push(Prisma.sql`l."remindAt"<=${new Date()}`);
  if (params.scheduled) conditions.push(Prisma.sql`l."remindAt" IS NOT NULL`);
  if (params.campaign) conditions.push(Prisma.sql`c.id=${params.campaign}`);
  if (params.mailbox) conditions.push(Prisma.sql`a.id=${params.mailbox}`);
  if (params.outcome === "UNLABELED") conditions.push(Prisma.sql`l.outcome IS NULL`);
  else if (params.outcome) conditions.push(Prisma.sql`l.outcome=${params.outcome}`);
  if (params.replies) {
    const { start, end } = reportPeriod(params.replies);
    conditions.push(leadsWithReplies(start, end));
  }
  const search = params.search?.trim().toLowerCase().slice(0, 150);
  if (search) {
    conditions.push(Prisma.sql`(
      strpos(lower(concat_ws(' ',l."firstName",l."lastName",l.email,l."companyName",c.name,a.email)),${search}) > 0
      OR EXISTS (SELECT 1 FROM "EmailLog" m WHERE m."leadId"=l.id
        AND m.type IN ('REPLIED','AUTOMATED','SENT','MANUAL_SENT','AI_REPLY')
        AND (strpos(lower(m.subject),${search}) > 0 OR strpos(lower(m."bodySnippet"),${search}) > 0))
    )`);
  }
  const after = params.after;
  const cursor = after
    ? Prisma.sql`WHERE "sentAt"<${new Date(after.time)}
      OR ("sentAt"=${new Date(after.time)} AND id>${after.id})`
    : Prisma.empty;
  // Only brief previews leave PostgreSQL. Search the complete thread before
  // pagination, with a stable secondary order for replies in the same second.
  const rows = await prisma.$queryRaw<Row[]>`
    WITH replies AS (
      SELECT DISTINCT ON ("leadId") "leadId", id,"sentAt","emailAccountId",subject,
        type='AUTOMATED' AS automatic, left("bodySnippet",200) AS preview
      FROM "EmailLog" WHERE type IN ('REPLIED','AUTOMATED') AND "leadId" IS NOT NULL
      ORDER BY "leadId","sentAt" DESC,id DESC
    ), matches AS (
      SELECT l.id, r.id AS "incomingId", l."firstName", l."lastName", l.email, l."companyName",
        l.status, l."lastReadAt", l.outcome, l."remindAt", r.subject, r.preview, r."sentAt", r.automatic,
        a.email AS mailbox, c.name AS campaign, a."disconnectedAt" IS NOT NULL AS disconnected, a."outreachEnabled", a."syncFailedAt" IS NOT NULL AS "syncFailed",
        (count(*) OVER())::int AS total
      FROM replies r JOIN "Lead" l ON l.id=r."leadId"
        JOIN "Campaign" c ON c.id=l."campaignId" JOIN "EmailAccount" a ON a.id=r."emailAccountId"
      WHERE ${Prisma.join(conditions, " AND ")}
    ), page AS (
      SELECT * FROM matches ${cursor} ORDER BY "sentAt" DESC, id LIMIT ${size + 1}
    )
    SELECT p.*,
      (SELECT count(*)::int FROM "EmailLog" x WHERE x."leadId"=p.id AND x.type='OPENED') AS opens,
      (SELECT count(*)::int FROM "EmailLog" x WHERE x."leadId"=p.id AND x.type='CLICKED') AS clicks
    FROM page p ORDER BY p."sentAt" DESC,p.id`;
  const blocked = await excludedEmails(
    prisma,
    workspaceId,
    rows.map((r) => r.email),
  );
  const threads = rows.slice(0, size).map((r) => ({
    id: r.id,
    incomingId: r.incomingId,
    firstName: r.firstName ?? "",
    lastName: r.lastName ?? "",
    leadName: [r.firstName, r.lastName].filter(Boolean).join(" ") || r.email,
    leadEmail: r.email,
    leadCompany: r.companyName || "Unknown Company",
    subject: r.subject || "No subject",
    lastMessagePreview: r.preview || "New reply",
    read: !!r.lastReadAt && r.lastReadAt >= r.sentAt,
    status: r.status,
    sentAt: r.sentAt.toISOString(),
    remindAt: r.remindAt?.toISOString() ?? null,
    outcome: r.outcome,
    automatic: r.automatic,
    mailbox: r.mailbox,
    campaign: r.campaign,
    deliveryPaused,
    stats: { opens: r.opens, clicks: r.clicks },
    replyUnavailable: blocked.has(r.email.toLowerCase())
      ? "This address cannot receive replies."
      : r.automatic
        ? "Automated message. Follow-ups have stopped. No reply is needed."
        : r.disconnected
          ? "Reconnect this account in Mailboxes to reply."
          : r.syncFailed
            ? "Sync this mailbox successfully before replying."
            : !r.outreachEnabled
              ? "Enable outreach for this mailbox to reply."
              : null,
  }));
  const last = threads.at(-1);
  return {
    threads,
    total: rows[0]?.total ?? 0,
    next: rows.length > size && last ? { time: last.sentAt, id: last.id } : null,
  };
}

export type InboxPage = Awaited<ReturnType<typeof getInboxPage>>;
export type InboxThread = InboxPage["threads"][number];

export async function setOutcome(id: string, outcome: string | null) {
  if (outcome !== null && !Object.hasOwn(outcomes, outcome)) throw new Error("Unknown conversation outcome.");
  await prisma.lead.update({
    where: { id, status: { in: ["REPLIED", "COMPLETED"] }, logs: { some: { type: "REPLIED" } } },
    data: { outcome },
    select: { id: true },
  });
}

export async function setReminder(id: string, incomingId: string, iso: string | null) {
  const remindAt = iso === null ? null : new Date(iso);
  if (remindAt && (!Number.isFinite(+remindAt) || +remindAt < Date.now()))
    throw new Error("Choose a future time.");
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Lead" WHERE id=${id} FOR UPDATE`;
    const latest = await tx.emailLog.findFirst({
      where: { leadId: id, type: { in: ["REPLIED", "AUTOMATED"] } },
      orderBy: [{ sentAt: "desc" }, { id: "desc" }],
      select: { id: true, type: true },
    });
    if (!latest || latest.id !== incomingId || latest.type !== "REPLIED")
      throw new Error("This conversation changed. Refresh first.");
    await tx.lead.update({ where: { id, status: "REPLIED" }, data: { remindAt }, select: { id: true } });
  });
}

export async function suggestReply(
  id: string,
  incomingId: string,
): Promise<{ draft?: string; error?: string }> {
  const incoming = await prisma.emailLog.findFirst({
    where: {
      leadId: id,
      type: { in: ["REPLIED", "AUTOMATED", "MANUAL_SENT", "AI_REPLY", "PENDING", "FAILED"] },
    },
    orderBy: [{ sentAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      type: true,
      subject: true,
      bodySnippet: true,
      emailAccount: {
        select: { workspaceId: true, disconnectedAt: true, syncFailedAt: true, outreachEnabled: true },
      },
      lead: {
        select: { firstName: true, email: true, status: true, campaign: { select: { workspaceId: true } } },
      },
    },
  });
  if (
    !incoming ||
    incoming.id !== incomingId ||
    incoming.type !== "REPLIED" ||
    !incoming.bodySnippet?.trim() ||
    incoming.lead?.status !== "REPLIED"
  )
    return { error: "Select a new, unanswered reply before requesting a draft." };
  const { lead, emailAccount } = incoming;
  const { workspaceId } = emailAccount;
  if (
    lead.campaign.workspaceId !== workspaceId ||
    emailAccount.disconnectedAt ||
    emailAccount.syncFailedAt ||
    !emailAccount.outreachEnabled ||
    (await suppressionReason(prisma, workspaceId, lead.email))
  )
    return { error: "This conversation is no longer eligible for replies." };
  if (demo) {
    const start = "Hi " + (lead.firstName || "there") + ",\n\n";
    const text = /remote|time zone/i.test(incoming.bodySnippet)
      ? "Thanks for asking about joining remotely. Which time zones should we plan around? I’ll check on the remote option and get back to you."
      : "Thanks for getting back to me. Would it help if I shared the discussion guide before the roundtable?";
    return { draft: start + text + "\n\nAlex" };
  }
  const config = await prisma.replyGuyConfig.findUnique({ where: { workspaceId } });
  if (!config?.anthropicApiKey)
    return { error: "Save an Anthropic key in Settings to use AI drafts. Automatic replies can stay off." };
  try {
    const draft = await generateAIResponse({
      apiKey: config.anthropicApiKey,
      context: config.businessContext,
      prompt: config.customPrompt,
      subject: incoming.subject ?? "",
      body: incoming.bodySnippet.slice(0, 12_000),
    });
    return draft ? { draft } : { error: "No draft suggested. Please review the message yourself." };
  } catch {
    return { error: "Couldn’t generate a draft. Check the provider key, model and usage limits." };
  }
}
