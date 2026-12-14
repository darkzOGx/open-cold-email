import Papa from "papaparse";
import { prisma } from "@/lib/prisma";
import { inspectPlan, planCampaign } from "@/lib/delivery-plan";
import { reviewRows } from "@/lib/campaign-review";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const campaign = await planCampaign(id);
  if (!campaign) return new Response("Campaign unavailable", { status: 404 });
  const plan = new URL(request.url).searchParams.get("all") === "1" ? await inspectPlan(campaign) : null;
  const header = plan ? "email,step,sender,state,reason,due_utc" : "email,issue,reason";
  const rows = reviewRows(prisma, campaign);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("\uFEFF" + header + "\r\n"));
    },
    async pull(controller) {
      const batch: string[][] = [];
      while (batch.length < 500) {
        const row = await rows.next();
        if (row.done) break;
        const { issue, email, reason } = row.value;
        if (plan) {
          const r = plan.explain(row.value);
          batch.push([email, String(r.step), r.sender, r.state, r.reason, r.due ?? ""]);
        } else if (issue) batch.push([email, issue, reason]);
      }
      if (batch.length)
        controller.enqueue(encoder.encode(Papa.unparse(batch, { escapeFormulae: true }) + "\r\n"));
      if (batch.length < 500) controller.close();
    },
    async cancel() {
      await rows.return();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="campaign-plan.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
