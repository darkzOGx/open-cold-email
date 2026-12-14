import { blocklistWhere } from "../../query";
import { csvAddress, csvDownload } from "@/lib/csv-download";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  const workspace = await prisma.workspace.findFirst({ select: { id: true } });
  if (!workspace) return new Response("Workspace unavailable", { status: 404 });
  const where = blocklistWhere(workspace.id, new URL(request.url).searchParams.get("q") ?? "");
  return csvDownload(
    "blocklist",
    ["email", "firstName", "lastName", "reason", "blockedAt"],
    (cursor, take) =>
      prisma.blockedEmail.findMany({
        where: { ...where, id: cursor ? { gt: cursor } : undefined },
        select: { id: true, email: true, firstName: true, lastName: true, reason: true, createdAt: true },
        orderBy: { id: "asc" },
        take,
      }),
    (entry) => [
      csvAddress(entry.email),
      entry.firstName,
      entry.lastName,
      entry.reason,
      entry.createdAt.toISOString(),
    ],
  );
}
