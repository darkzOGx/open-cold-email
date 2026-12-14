import type { Prisma } from "@prisma/client";

// A new reservation may still be in flight. Five minutes only changes when
// it appears in this report. It never releases a delivery key or a slot.
export function unconfirmedWhere(campaignId: string, at = new Date()) {
  return {
    campaignId,
    OR: [{ type: "FAILED" }, { type: "PENDING", sentAt: { lt: new Date(at.getTime() - 300_000) } }],
  };
}

export const attemptDetails = {
  id: true,
  type: true,
  messageId: true,
  subject: true,
  sentAt: true,
  lead: { select: { email: true } },
  emailAccount: { select: { email: true } },
} as const satisfies Prisma.EmailLogSelect;

export type UnconfirmedAttempt = Prisma.EmailLogGetPayload<{ select: typeof attemptDetails }>;
