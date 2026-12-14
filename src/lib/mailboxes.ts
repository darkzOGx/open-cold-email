import type { Prisma } from "@prisma/client";
import { midnight, ramp, slotFor, warmupDay } from "./sending-window";
import { excludedEmails } from "./suppression";

export function slotKey(id: string, now: Date, slot: number) {
  return [id, now.toISOString().slice(0, 10), slot].join(":");
}

// One lock for all reservation types, including aliases with shared SMTP logins.
// No network I/O inside the transaction. UI previews never acquire this lock.
export async function lockDelivery(tx: Prisma.TransactionClient, workspaceId: string) {
  const [row] = await tx.$queryRaw<{ deliveryPaused: boolean }[]>`
    SELECT "deliveryPaused" FROM "Workspace" WHERE id = ${workspaceId} FOR UPDATE`;
  return !!row && !row.deliveryPaused;
}

// Keep the same lock order as campaign edits, lead transfers and launch review.
// The workspace is stable while a contact moves between its campaigns.
export async function lockRecipient(tx: Prisma.TransactionClient, leadId: string) {
  const [workspace] = await tx.$queryRaw<{ deliveryPaused: boolean }[]>`
    SELECT w."deliveryPaused" FROM "Workspace" w
    JOIN "Campaign" c ON c."workspaceId" = w.id
    JOIN "Lead" l ON l."campaignId" = c.id
    WHERE l.id = ${leadId} FOR UPDATE OF w`;
  if (!workspace || workspace.deliveryPaused) return false;
  await tx.$queryRaw`SELECT id FROM "Lead" WHERE id = ${leadId} FOR UPDATE`;
  return true;
}

export async function mailboxBudgets(db: Prisma.TransactionClient, workspaceId: string, now = new Date()) {
  const start = midnight(now);
  const rows = await db.emailAccount.findMany({
    where: { workspaceId, OR: [{ disconnectedAt: null }, { lastSentAt: { gte: start } }] },
    orderBy: [{ lastSentAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
    select: {
      id: true,
      email: true,
      name: true,
      provider: true,
      smtpHost: true,
      smtpUser: true,
      imapUser: true,
      lastSentAt: true,
      sentToday: true,
      dailyLimit: true,
      disconnectedAt: true,
      warmupEnabled: true,
      warmupStartedAt: true,
      warmupBaseDay: true,
      warmupCap: true,
      outreachEnabled: true,
      replyReserve: true,
      repliesToday: true,
      lastSyncAt: true,
      syncFailedAt: true,
    },
  });
  const active = rows.filter((r) => !r.disconnectedAt);
  const warm = active.filter((r) => r.warmupEnabled && r.imapUser.trim().toLowerCase() === r.email);
  const excluded = await excludedEmails(
    db,
    workspaceId,
    warm.map((r) => r.email),
  );
  const participants = warm.filter((r) => !r.syncFailedAt && !excluded.has(r.email));
  const events = await db.warmupMessage.findMany({
    where: { workspaceId, createdAt: { gte: start, lt: new Date(start.getTime() + 86_400_000) } },
    select: { slotKey: true, fromId: true, replyToId: true },
  });
  const keys = new Set(events.map((e) => e.slotKey));
  const attempts = new Map<string, { checks: number; replies: number }>();
  for (const e of events) {
    const n = attempts.get(e.fromId) ?? { checks: 0, replies: 0 };
    n[e.replyToId ? "replies" : "checks"]++;
    attempts.set(e.fromId, n);
  }
  type Pool = {
    id: string;
    size: number;
    limit: number;
    used: number;
    reserve: number;
    replies: number;
    warm: number;
    planned: number;
  };
  const pools = new Map<string, Pool>();
  const login = (a: (typeof rows)[number]) =>
    JSON.stringify([a.smtpHost.toLowerCase().replace(/\.$/, ""), a.smtpUser.trim().toLowerCase()]);
  for (const a of rows) {
    const key = login(a);
    const p = pools.get(key) ?? {
      id: a.id,
      size: 0,
      limit: Infinity,
      used: 0,
      reserve: 0,
      replies: 0,
      warm: 0,
      planned: 0,
    };
    if (!a.disconnectedAt) {
      p.size++;
      p.limit = Math.min(p.limit, a.dailyLimit);
      p.reserve = Math.max(p.reserve, a.replyReserve);
    }
    if (a.lastSentAt && a.lastSentAt >= start) {
      p.used += a.sentToday;
      p.replies += a.repliesToday;
    }
    pools.set(key, p);
  }
  const permitted = new Set(participants.map((a) => a.id));
  const domain = (email: string) => email.split("@").at(-1)!;
  const budgets = active.map((a) => {
    const pool = pools.get(login(a))!;
    const peers = !permitted.has(a.id)
      ? []
      : participants.filter((b) => domain(a.email) !== domain(b.email)).map((b) => b.id);
    const day = warmupDay(a.warmupBaseDay, a.warmupStartedAt, now);
    const target = peers.length ? ramp(day, a.warmupCap) : 0;
    const { current, remaining } = slotFor(target, now);
    const { checks, replies } = attempts.get(a.id) ?? { checks: 0, replies: 0 };
    const taken = keys.has(slotKey(a.id, now, current));
    const outstanding = Math.max(0, Math.min(target - checks, remaining - Number(taken)));
    pool.warm += checks + replies;
    pool.planned += outstanding;
    return {
      id: a.id,
      email: a.email,
      name: a.name,
      provider: a.provider,
      domain: domain(a.email),
      lastSyncAt: a.lastSyncAt,
      syncFailedAt: a.syncFailedAt,
      dailyLimit: a.dailyLimit,
      replyReserve: a.replyReserve,
      warmupEnabled: a.warmupEnabled,
      outreachEnabled: a.outreachEnabled,
      outreachReady: a.outreachEnabled && !a.syncFailedAt,
      warmupCap: a.warmupCap,
      day,
      target,
      checks,
      replies,
      outstanding,
      peers,
      pool,
      dueSlot: outstanding && !taken ? current : 0,
      canWarm: a.imapUser.trim().toLowerCase() === a.email && !excluded.has(a.email),
    };
  });
  return budgets.map(({ pool: p, ...a }) => {
    const free = Math.max(0, p.limit - p.used);
    const reserved = Math.min(free, Math.max(0, p.reserve - p.replies));
    const planned = Math.min(free - reserved, p.planned);
    return {
      ...a,
      pool: p.id,
      shared: p.size > 1,
      limit: p.limit,
      used: p.used,
      warmUsed: p.warm,
      planned,
      reserved,
      free,
      available: a.syncFailedAt ? 0 : free - reserved - planned,
    };
  });
}

export type MailboxBudget = Awaited<ReturnType<typeof mailboxBudgets>>[number];
