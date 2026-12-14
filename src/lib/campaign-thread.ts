import type { Prisma } from "@prisma/client";
import type { SequenceStep } from "../app/campaigns/model";

type Recipient = { id: string; currentStep: number; assignedAccountId: string | null };
type Thread = { subject: string; messageId: string; root: string };

export function deliveryKey(campaignId: string, leadId: string, order: number) {
  return JSON.stringify([campaignId, leadId, order]);
}

export function needsThread(step: Pick<SequenceStep, "subject" | "variants">) {
  return (step.variants.length ? step.variants : [step]).some((v) => !v.subject?.trim());
}

function isMessageId(id: string | null): id is string {
  return !!id && /^<[^<>\s@]+@[^<>\s@]+>$/.test(id);
}

// Never infer a parent from address or time. Only the exact preceding step on
// the assigned mailbox can supply the subject and Message-ID for a follow-up.
export async function previousThreads(
  db: Prisma.TransactionClient,
  campaignId: string,
  recipients: Recipient[],
) {
  const matches = new Map<string, Thread>();
  const byKey = new Map(
    recipients
      .filter((r) => r.currentStep > 0 && r.assignedAccountId)
      .map((r) => [deliveryKey(campaignId, r.id, r.currentStep), r]),
  );
  if (!byKey.size) return matches;
  const logs = await db.emailLog.findMany({
    where: { campaignId, type: "SENT", deliveryKey: { in: [...byKey.keys()] } },
    select: {
      leadId: true,
      deliveryKey: true,
      emailAccountId: true,
      messageId: true,
      threadId: true,
      subject: true,
    },
  });
  for (const log of logs) {
    const lead = byKey.get(log.deliveryKey ?? "");
    if (
      !lead ||
      lead.id !== log.leadId ||
      lead.assignedAccountId !== log.emailAccountId ||
      !isMessageId(log.messageId)
    )
      continue;
    const subject = log.subject?.replace(/[\r\n]+/g, " ").trim();
    if (!subject) continue;
    matches.set(lead.id, {
      subject: /^re:/i.test(subject) ? subject : "Re: " + subject,
      messageId: log.messageId,
      root: isMessageId(log.threadId) ? log.threadId : log.messageId,
    });
  }
  return matches;
}

export async function threadReferences(
  db: Prisma.TransactionClient,
  campaignId: string,
  leadId: string,
  emailAccountId: string,
  parent: Thread,
) {
  if (parent.root === parent.messageId) return parent.messageId;
  const chain = await db.emailLog.findMany({
    where: {
      campaignId,
      leadId,
      emailAccountId,
      type: "SENT",
      threadId: parent.root,
    },
    orderBy: [{ sentAt: "asc" }, { id: "asc" }],
    select: { messageId: true },
  });
  const earlier = chain
    .map((row) => row.messageId)
    .filter(isMessageId)
    .filter((id) => id !== parent.messageId);
  return [...new Set([parent.root, ...earlier, parent.messageId])].join(" ");
}
