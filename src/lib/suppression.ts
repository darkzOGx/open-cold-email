import type { Prisma } from "@prisma/client";

export async function suppressionReason(db: Prisma.TransactionClient, workspaceId: string, address: string) {
  const email = { in: [address.trim()], mode: "insensitive" as const };
  if (await db.blockedEmail.findFirst({ where: { workspaceId, email }, select: { id: true } }))
    return "Blocked";
  const suppressed = await db.lead.findFirst({
    where: { campaign: { workspaceId }, email, status: { in: ["BOUNCED", "UNSUBSCRIBED"] } },
    select: { status: true },
  });
  if (!suppressed) return null;
  return suppressed.status === "BOUNCED" ? "Bounced" : "Unsubscribed";
}

/** Address comparisons across imports and sends are scoped to a single workspace. */
export async function excludedEmails(
  db: Prisma.TransactionClient,
  workspaceId: string,
  emails: string[],
  campaignId?: string,
) {
  if (!emails.length) return new Set<string>();
  const email = { in: emails, mode: "insensitive" as const };
  const [blocked, existing] = await Promise.all([
    db.blockedEmail.findMany({ where: { workspaceId, email }, select: { email: true } }),
    db.lead.findMany({
      where: {
        campaign: { workspaceId },
        email,
        OR: [{ status: { in: ["BOUNCED", "UNSUBSCRIBED"] } }, ...(campaignId ? [{ campaignId }] : [])],
      },
      select: { email: true },
    }),
  ]);
  return new Set([...blocked, ...existing].map((row) => row.email.toLowerCase()));
}

export async function optOut(tx: Prisma.TransactionClient, workspaceId: string, addresses: string[]) {
  await tx.blockedEmail.createMany({
    data: addresses.map((email) => ({ email, workspaceId, reason: "UNSUBSCRIBED" })),
    skipDuplicates: true,
  });
  await tx.lead.updateMany({
    where: {
      campaign: { workspaceId },
      email: { in: addresses, mode: "insensitive" },
      status: { not: "BOUNCED" },
    },
    data: { status: "UNSUBSCRIBED", nextScheduledAt: null, remindAt: null },
  });
}
