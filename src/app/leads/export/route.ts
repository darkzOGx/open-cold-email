import Papa from "papaparse";
import { Prisma } from "@prisma/client";
import { customKey } from "@/components/lead-csv";
import { fieldValue } from "@/lib/spintax";
import { prisma } from "@/lib/prisma";
import { leadWhere } from "../query";

/** Export the whole filtered result, without building one giant array in memory. */
export async function GET(request: Request) {
  const workspace = await prisma.workspace.findFirst({ select: { id: true } });
  if (!workspace) return new Response("Workspace unavailable", { status: 404 });
  const params = new URL(request.url).searchParams;
  const where = leadWhere(
    workspace.id,
    params.get("q") ?? "",
    params.get("campaign") ?? "",
    params.get("status") ?? "",
  );
  const campaign = params.get("campaign");
  const keys = await prisma.$queryRaw<{ key: string }[]>`
    SELECT DISTINCT jsonb_object_keys(l.variables) AS key FROM "Lead" l
    JOIN "Campaign" c ON c.id=l."campaignId"
    WHERE c."workspaceId"=${workspace.id} AND jsonb_typeof(l.variables)='object'
      ${campaign ? Prisma.sql`AND c.id=${campaign}` : Prisma.empty}
    ORDER BY key`;
  const fields = keys.map((row) => row.key).filter(customKey);
  const header = [
    "email",
    "firstName",
    "lastName",
    "companyName",
    "campaign",
    "status",
    "outcome",
    "remindAt",
    ...fields.map((k) => "var:" + k),
  ];
  const encoder = new TextEncoder();
  let cursor: string | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("\uFEFF" + header.join(",") + "\r\n"));
    },
    async pull(controller) {
      const leads = await prisma.lead.findMany({
        where: { ...where, id: cursor ? { gt: cursor } : undefined },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          companyName: true,
          variables: true,
          outcome: true,
          remindAt: true,
          campaign: { select: { name: true } },
          status: true,
        },
        orderBy: { id: "asc" },
        take: 500,
      });
      if (leads.length) {
        const rows = leads.map((l) => [
          l.email,
          l.firstName,
          l.lastName,
          l.companyName,
          l.campaign.name,
          l.status,
          l.outcome,
          l.remindAt?.toISOString() ?? "",
          ...fields.map((k) => fieldValue((l.variables ?? {}) as Record<string, unknown>, k)),
        ]);
        controller.enqueue(encoder.encode(Papa.unparse(rows, { escapeFormulae: true }) + "\r\n"));
        cursor = leads[leads.length - 1].id;
      }
      if (leads.length < 500) controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="open-cold-email-leads.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
