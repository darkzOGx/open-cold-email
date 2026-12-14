import { getReport, type ReportParams } from "@/lib/report";
import { Dashboard } from "@/components/Dashboard";

import { prisma } from "@/lib/prisma";
import { summarizeFleet } from "@/lib/fleet";
import { mailboxBudgets } from "@/lib/mailboxes";

export default async function Home({ searchParams }: { searchParams: ReportParams }) {
  const { id, deliveryPaused } = await prisma.workspace.findFirstOrThrow({
    select: { id: true, deliveryPaused: true },
  });
  const [report, boxes] = await Promise.all([getReport(searchParams), mailboxBudgets(prisma, id)]);
  return <Dashboard report={report} today={{ ...summarizeFleet(boxes), deliveryPaused }} />;
}
