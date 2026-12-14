import Papa from "papaparse";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const { id: workspaceId } = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  const encoder = new TextEncoder();
  let cursor: string | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("\uFEFFsender,recipient,kind,at_utc\r\n"));
    },
    async pull(controller) {
      const events = await prisma.warmupHistory.findMany({
        where: { workspaceId, sourceKey: cursor ? { gt: cursor } : undefined },
        orderBy: { sourceKey: "asc" },
        take: 500,
      });
      if (events.length) {
        const rows = events.map((e) => [e.sender, e.recipient, e.kind, e.at.toISOString()]);
        controller.enqueue(encoder.encode(Papa.unparse(rows, { escapeFormulae: true }) + "\r\n"));
        cursor = events.at(-1)!.sourceKey;
      }
      if (events.length < 500) controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="open-cold-email-warmup-history.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
