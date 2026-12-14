"use server";

import { reviewCampaign } from "@/lib/campaign-review";
import { prisma } from "@/lib/prisma";
import { lockDelivery, mailboxBudgets } from "@/lib/mailboxes";
import { warmupDay } from "@/lib/sending-window";
import { suppressionReason } from "@/lib/suppression";

export type MailboxPolicy = {
  dailyLimit: number;
  replyReserve: number;
  warmupCap: number;
  outreachEnabled: boolean;
  warmupEnabled: boolean;
  controlled: boolean;
};

export async function saveMailboxPolicy(id: string, policy: MailboxPolicy): Promise<{ error?: string }> {
  const { dailyLimit, replyReserve, warmupCap, outreachEnabled, warmupEnabled, controlled } = policy;
  if (
    ![dailyLimit, replyReserve, warmupCap].every(Number.isInteger) ||
    dailyLimit < 1 ||
    dailyLimit > 10000 ||
    replyReserve < 0 ||
    replyReserve > dailyLimit ||
    warmupCap < 1 ||
    warmupCap > 35 ||
    typeof outreachEnabled !== "boolean" ||
    typeof warmupEnabled !== "boolean"
  )
    return { error: "Check the daily limit, reply reserve and warmup cap." };
  if (warmupEnabled && controlled !== true)
    return { error: "Confirm mailbox ownership and provider permission for automated tests." };

  return prisma.$transaction(async (tx) => {
    const { id: workspaceId } = await tx.workspace.findFirstOrThrow({ select: { id: true } });
    await lockDelivery(tx, workspaceId);
    const account = await tx.emailAccount.findFirst({ where: { id, workspaceId, disconnectedAt: null } });
    if (!account) return { error: "This mailbox is unavailable." };
    if (
      warmupEnabled &&
      (account.imapUser.trim().toLowerCase() !== account.email ||
        (await suppressionReason(tx, workspaceId, account.email)))
    )
      return { error: "Warmup needs a matching IMAP login and an unblocked address." };
    const now = new Date();
    const day = warmupDay(account.warmupBaseDay, account.warmupStartedAt, now);
    await tx.emailAccount.update({
      where: { id },
      data: {
        dailyLimit,
        replyReserve,
        warmupCap,
        warmupEnabled,
        outreachEnabled,
        ...(warmupEnabled !== account.warmupEnabled && {
          warmupStartedAt: warmupEnabled ? now : null,
          warmupBaseDay: day,
        }),
      },
      select: { id: true },
    });
    return {};
  });
}

export async function setDeliveryPaused(paused: boolean) {
  if (typeof paused !== "boolean") throw new Error("Choose a delivery state.");
  const { id } = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  await prisma.workspace.update({ where: { id }, data: { deliveryPaused: paused }, select: { id: true } });
}

export async function getLaunchPlan(id: string) {
  const now = new Date();
  const { id: workspaceId, deliveryPaused } = await prisma.workspace.findFirstOrThrow({
    select: { id: true, deliveryPaused: true },
  });
  const [mailboxes, campaign] = await Promise.all([
    mailboxBudgets(prisma, workspaceId, now),
    prisma.campaign.findUniqueOrThrow({
      where: { id, workspaceId },
      include: {
        senders: { select: { emailAccountId: true } },
        steps: { orderBy: { order: "asc" }, include: { variants: true } },
      },
    }),
  ]);
  const review = await reviewCampaign(prisma, campaign, now);
  const previous = new Set([...campaign.senders.map((s) => s.emailAccountId), ...review.required]);
  const selected = mailboxes.filter((m) => m.outreachReady && previous.has(m.id)).map((m) => m.id);
  return { id, mailboxes, deliveryPaused, selected, ...review };
}
