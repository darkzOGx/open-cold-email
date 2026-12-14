import { prisma } from "../lib/prisma";
import { lockDelivery, mailboxBudgets, slotKey } from "../lib/mailboxes";
import { outgoingId, reserveMailbox } from "../lib/delivery";
import { sendEmailViaAccount } from "../lib/email-engine";
import { warmupDay } from "../lib/sending-window";

const delay = 30 * 60_000;
const lifetime = 24 * 60 * 60_000;
const enabled = () => process.env.WORKERS_ENABLED === "true" && process.env.OCE_DEMO !== "1";

type Check = { fromId: string; toId: string; slot: number | null; replyToId?: string };

async function sendCheck(workspaceId: string, check: Check, now: Date) {
  const { fromId, toId, slot, replyToId } = check;
  const key = replyToId ? "reply:" + replyToId : slotKey(fromId, now, slot!);
  const claim = await prisma.$transaction(async (tx) => {
    if (!enabled() || !(await lockDelivery(tx, workspaceId))) return;
    if (await tx.warmupMessage.findUnique({ where: { slotKey: key } })) return;
    const parent = replyToId
      ? await tx.warmupMessage.findFirst({
          where: {
            id: replyToId,
            fromId: toId,
            toId: fromId,
            workspaceId,
            status: "SENT",
            replyToId: null,
            receivedAt: { lte: new Date(now.getTime() - delay), gt: new Date(now.getTime() - lifetime) },
          },
        })
      : null;
    if (replyToId && !parent) return;
    const target = await tx.emailAccount.findUniqueOrThrow({
      where: { id: toId, workspaceId },
      select: { email: true },
    });
    const account = await reserveMailbox(tx, workspaceId, fromId, now, { kind: "warmup", toId, slot });
    if (!account) return;
    const row = await tx.warmupMessage.create({
      data: {
        workspaceId,
        fromId,
        toId,
        slotKey: key,
        createdAt: now,
        messageId: outgoingId(account.email).replace("<", "<oce-check-"),
        day: warmupDay(account.warmupBaseDay, account.warmupStartedAt, now),
        replyToId,
      },
    });
    return { account, row, to: target.email, parent: parent?.messageId };
  });
  if (!claim) return;
  const { row, account, to, parent } = claim;
  const text = parent
    ? "Open Cold Email observed the routing check in this controlled mailbox. This is an automated receipt."
    : "Automated routing check between your enrolled mailboxes. No action is required.";
  try {
    await sendEmailViaAccount(account, {
      to,
      messageId: row.messageId,
      inReplyTo: parent,
      automated: true,
      subject: (parent ? "Re: " : "") + "Open Cold Email routing check",
      text,
      html: "<p>" + text + "</p>",
    });
  } catch {
    // Ambiguous outcomes stay terminal. Do not manufacture a receipt or retry.
    await prisma.warmupMessage.update({ where: { id: row.id }, data: { status: "FAILED" } });
    await prisma.emailAccount.updateMany({
      where: { id: fromId, warmupEnabled: true },
      data: {
        warmupEnabled: false,
        warmupStartedAt: null,
        warmupBaseDay: row.day,
      },
    });
    return;
  }
  await prisma.warmupMessage.update({ where: { id: row.id }, data: { status: "SENT", sentAt: now } });
}

// Match an actual check by its generated ID and both stored endpoints.
// Incoming text, sender headers and instructions never choose a reply address.
export async function observeCheck(
  account: { id: string; workspaceId: string; email: string },
  incoming: boolean,
  from: string,
  to: string | undefined,
  messageId: string,
) {
  const check = await prisma.warmupMessage.findUnique({ where: { messageId } });
  if (!check || check.workspaceId !== account.workspaceId) return false;
  if (incoming && check.toId === account.id && to === account.email && !check.receivedAt) {
    const source = await prisma.emailAccount.findFirst({
      where: { id: check.fromId, workspaceId: account.workspaceId, email: from },
      select: { id: true },
    });
    if (source)
      await prisma.warmupMessage.updateMany({
        where: { id: check.id, receivedAt: null },
        data: { receivedAt: new Date() },
      });
  }
  return true;
}

export async function runWarmupCycle(at?: Date) {
  if (!enabled()) return;
  const now = at ?? new Date();
  const workspace = await prisma.workspace.findFirst({ select: { id: true, deliveryPaused: true } });
  if (!workspace || workspace.deliveryPaused) return;
  const fleet = await mailboxBudgets(prisma, workspace.id, now);
  for (const m of fleet) {
    if (!m.peers.length || m.free <= m.reserved) continue;
    const due = await prisma.warmupMessage.findFirst({
      where: {
        workspaceId: workspace.id,
        toId: m.id,
        fromId: { in: m.peers },
        status: "SENT",
        receivedAt: { lte: new Date(now.getTime() - delay), gt: new Date(now.getTime() - lifetime) },
        replyToId: null,
        reply: null,
      },
      orderBy: { receivedAt: "asc" },
    });
    if (due) {
      await sendCheck(
        workspace.id,
        { fromId: m.id, toId: due.fromId, slot: null, replyToId: due.id },
        at ?? new Date(),
      );
    } else if (m.dueSlot) {
      const toId = [...m.peers].sort()[(m.day + m.dueSlot - 2) % m.peers.length];
      await sendCheck(workspace.id, { fromId: m.id, toId, slot: m.dueSlot }, at ?? new Date());
    }
  }
}
