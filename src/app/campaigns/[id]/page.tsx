import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { CampaignDetailsClient } from "@/components/CampaignDetailsClient";
import { campaignStats, emptyStats } from "@/lib/metrics";
import { readSchedule } from "../model";

export default async function CampaignDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const campaign = await prisma.campaign.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      status: true,
      schedule: true,
      pauseReason: true,
      createdAt: true,
      workspace: {
        select: {
          _count: { select: { emailAccounts: { where: { disconnectedAt: null, outreachEnabled: true } } } },
        },
      },
      steps: {
        orderBy: { order: "asc" },
        include: { variants: { orderBy: { name: "asc" } } },
      },
      _count: { select: { leads: true } },
    },
  });
  if (!campaign) notFound();

  const remaining = await prisma.lead.count({
    where: {
      campaignId: id,
      OR: [{ status: "PENDING" }, { status: "CONTACTED", currentStep: { lt: campaign.steps.length } }],
    },
  });
  const unconfirmed = {
    campaignId: id,
    OR: [{ type: "FAILED" }, { type: "PENDING", sentAt: { lt: new Date(Date.now() - 300_000) } }],
  };
  const [{ totals, variants }, held, heldCount] = await Promise.all([
    campaignStats(id),
    prisma.emailLog.findMany({
      where: unconfirmed,
      orderBy: { sentAt: "desc" },
      take: 50,
      select: { lead: { select: { email: true } } },
    }),
    prisma.emailLog.count({ where: unconfirmed }),
  ]);
  const schedule = readSchedule(campaign.schedule);
  const legacy =
    !campaign.schedule ||
    typeof campaign.schedule !== "object" ||
    !("days" in campaign.schedule) ||
    !Array.isArray(campaign.schedule.days) ||
    campaign.schedule.days.some((d) => typeof d !== "number");

  return (
    <CampaignDetailsClient
      campaign={{
        id,
        name: campaign.name,
        status: campaign.status,
        pauseReason: campaign.pauseReason,
        created: campaign.createdAt.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        }),
        schedule: legacy ? null : schedule,
        accounts: campaign.workspace._count.emailAccounts,
        leads: campaign._count.leads,
        remaining,
        stats: totals.get(id) ?? emptyStats,
        held: held.map((log) => log.lead?.email ?? "Deleted lead"),
        heldCount,
        steps: campaign.steps.map((step) => ({
          ...step,
          variants: step.variants.map((v) => ({ ...v, stats: variants.get(v.id) ?? emptyStats })),
        })),
      }}
    />
  );
}
