import { prisma } from "@/lib/prisma";
import { mailboxBudgets } from "@/lib/mailboxes";
import { warmupWeek } from "@/lib/metrics";
import { MailboxHub } from "@/components/MailboxHub";

export default async function Mailboxes() {
  const workspace = await prisma.workspace.findFirstOrThrow({ select: { id: true, deliveryPaused: true } });
  const workspaceId = workspace.id;
  const [boxes, messages, archive, historyCount, addresses, week] = await Promise.all([
    mailboxBudgets(prisma, workspaceId),
    prisma.warmupMessage.findMany({
      where: { workspaceId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        fromId: true,
        toId: true,
        createdAt: true,
        status: true,
        receivedAt: true,
        replyToId: true,
      },
    }),
    prisma.warmupIdentity.findMany({
      where: { workspaceId },
      orderBy: { email: "asc" },
      select: { email: true, day: true, lastReset: true },
    }),
    prisma.warmupHistory.count({ where: { workspaceId } }),
    prisma.emailAccount.findMany({ where: { workspaceId }, select: { id: true, email: true } }),
    warmupWeek(workspaceId),
  ]);
  const emails = new Map(addresses.map((m) => [m.id, m.email]));
  const recent = messages.map((m) => ({
    id: m.id,
    from: emails.get(m.fromId) ?? "Disconnected",
    to: emails.get(m.toId) ?? "Disconnected",
    at: m.createdAt.toISOString(),
    reply: !!m.replyToId,
    result: m.receivedAt
      ? "Observed"
      : m.status === "SENT"
        ? "Sent"
        : m.status === "FAILED"
          ? "Unconfirmed"
          : "Pending",
  }));
  return (
    <MailboxHub
      week={week}
      mailboxes={boxes}
      paused={workspace.deliveryPaused}
      recent={recent}
      archive={archive}
      historyCount={historyCount}
      googleEnabled={
        !!process.env.GOOGLE_CLIENT_ID &&
        !!process.env.GOOGLE_CLIENT_SECRET &&
        !process.env.GOOGLE_CLIENT_ID.startsWith("INSERT_")
      }
    />
  );
}
