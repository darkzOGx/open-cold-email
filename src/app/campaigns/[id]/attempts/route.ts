import { csvAddress, csvDownload } from "@/lib/csv-download";
import { prisma } from "@/lib/prisma";
import { attemptDetails, unconfirmedWhere } from "@/lib/unconfirmed";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const workspace = await prisma.workspace.findFirst({ select: { id: true } });
  if (
    !workspace ||
    !(await prisma.campaign.findUnique({
      where: { id, workspaceId: workspace.id },
      select: { id: true },
    }))
  )
    return new Response("Campaign unavailable", { status: 404 });

  const where = unconfirmedWhere(id);
  return csvDownload(
    "unconfirmed",
    ["attempted_utc", "state", "sender", "recipient", "subject", "message_id"],
    (cursor, take) =>
      prisma.emailLog.findMany({
        where: { ...where, id: cursor ? { gt: cursor } : undefined },
        select: attemptDetails,
        orderBy: { id: "asc" },
        take,
      }),
    (row) => [
      row.sentAt.toISOString(),
      row.type,
      csvAddress(row.emailAccount.email),
      row.lead && csvAddress(row.lead.email),
      row.subject,
      row.messageId,
    ],
  );
}
