import type { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";

import { lockDelivery, mailboxBudgets } from "./mailboxes";
import { midnight } from "./sending-window";

type Purpose =
  | { kind: "campaign"; campaignId: string }
  | { kind: "reply" }
  | { kind: "warmup"; toId: string; slot: number | null };

// Claims are serialized across connections. SMTP runs after this transaction commits.
// A lost acknowledgement still consumes a slot and leaves the delivery key in place.
export async function reserveMailbox(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  assignedId: string | null,
  now: Date,
  purpose: Purpose,
) {
  if (!(await lockDelivery(tx, workspaceId))) return null;
  const budgets = await mailboxBudgets(tx, workspaceId, now);
  const approved = new Set(
    purpose.kind === "campaign"
      ? (
          await tx.campaignMailbox.findMany({
            where: { campaignId: purpose.campaignId, campaign: { workspaceId, status: "ACTIVE" } },
            select: { emailAccountId: true },
          })
        ).map((row) => row.emailAccountId)
      : [],
  );
  const candidate = budgets.find((m) => {
    if (m.syncFailedAt || (assignedId && assignedId !== m.id) || m.free < 1) return false;
    if (purpose.kind === "warmup")
      return (
        !!assignedId &&
        m.free > m.reserved &&
        m.peers.includes(purpose.toId) &&
        (purpose.slot === null || (purpose.slot > 0 && m.dueSlot === purpose.slot))
      );
    if (!m.outreachEnabled) return false;
    if (purpose.kind === "reply") return !!assignedId;
    return approved.has(m.id) && m.available > 0;
  });
  if (!candidate) return null;
  const account = await tx.emailAccount.findUniqueOrThrow({ where: { id: candidate.id } });
  if (account.disconnectedAt || account.syncFailedAt) return null;
  const same = account.lastSentAt && account.lastSentAt >= midnight(now);
  await tx.emailAccount.update({
    where: { id: account.id },
    data: {
      sentToday: (same ? account.sentToday : 0) + 1,
      lastSentAt: now,
      repliesToday: (same ? account.repliesToday : 0) + Number(purpose.kind === "reply"),
    },
    select: { id: true },
  });
  return account;
}

export function outgoingId(email: string) {
  return "<" + randomUUID() + "@" + email.split("@")[1] + ">";
}

export function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// Only a permanent recipient rejection with an explicit bad-mailbox code is a
// hard bounce. Policy errors, greylisting, authentication and timeouts aren't.
export function invalidMailbox(error: unknown) {
  const smtp = error as { command?: string; response?: string; responseCode?: number };
  return (
    smtp?.command === "RCPT TO" &&
    (smtp.responseCode ?? 0) >= 500 &&
    /^5\d\d[ -]5\.1\.1(?:\s|$)/.test(smtp.response ?? "")
  );
}

export async function markBounce(tx: Prisma.TransactionClient, workspaceId: string, email: string) {
  const address = email.trim().toLowerCase();
  await tx.blockedEmail.createMany({
    data: [{ workspaceId, email: address, reason: "BOUNCED" }],
    skipDuplicates: true,
  });
  await tx.lead.updateMany({
    where: {
      email: { in: [address], mode: "insensitive" },
      campaign: { workspaceId },
      status: { not: "UNSUBSCRIBED" },
    },
    data: { status: "BOUNCED", nextScheduledAt: null, remindAt: null },
  });
}
