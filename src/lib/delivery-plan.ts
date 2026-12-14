import { prisma } from "./prisma";
import { demo } from "./demo";
import { reviewRows } from "./campaign-review";
import { mailboxBudgets } from "./mailboxes";
import { nextWindow } from "./sending-window";
import { sequenceError } from "../app/campaigns/model";

export async function planCampaign(id: string) {
  const { id: workspaceId } = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  return prisma.campaign.findUnique({
    where: { id, workspaceId },
    include: {
      steps: { orderBy: { order: "asc" }, include: { variants: true } },
      workspace: { select: { deliveryPaused: true } },
      senders: { select: { emailAccountId: true } },
    },
  });
}

type Campaign = NonNullable<Awaited<ReturnType<typeof planCampaign>>>;
type Row = Awaited<ReturnType<ReturnType<typeof reviewRows>["next"]>>["value"] & object;
export type PlanState = "review" | "waiting" | "eligible";

export async function inspectPlan(campaign: Campaign, now = new Date()) {
  const boxes = await mailboxBudgets(prisma, campaign.workspaceId, now);
  const enabled = new Set(campaign.senders.map((s) => s.emailAccountId));
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const selected = boxes.filter((b) => b.outreachEnabled && enabled.has(b.id));
  const approved = selected.filter((b) => b.outreachReady);
  const window = nextWindow(campaign.schedule, now);
  const invalid = sequenceError(campaign.steps);
  const next = window
    ? new Date(window.start).toLocaleString("en-US", {
        timeZone: window.timezone,
        weekday: "short",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      })
    : null;

  function explain(row: Row) {
    const assigned = row.sender ? byId.get(row.sender) : undefined;
    const sender = row.sender ? (assigned?.email ?? "Disconnected") : "At send time";
    function result(state: PlanState, reason: string) {
      return {
        id: row.id,
        email: row.email,
        step: row.step,
        sender,
        state,
        reason,
        due: row.due?.toISOString() ?? null,
      };
    }
    if (row.issue) return result("review", row.reason);
    if (!window || invalid) return result("review", invalid || "Choose a valid sending window.");
    if (row.sender && !assigned?.outreachEnabled)
      return result("review", "Reconnect and enable the original mailbox.");
    if (campaign.status === "DRAFT") return result("waiting", "Draft · choose senders at launch");
    if (campaign.status !== "ACTIVE") return result("waiting", "Campaign is paused");
    if (campaign.workspace.deliveryPaused) return result("waiting", "Workspace delivery is paused");
    if (!demo && process.env.WORKERS_ENABLED !== "true") return result("waiting", "Delivery workers are off");
    if (assigned?.syncFailedAt || (selected.length && !approved.length))
      return result("waiting", "Inbox sync failed. Retry sync in Unibox.");
    if (!approved.length || (row.sender && !enabled.has(row.sender)))
      return result("review", "No eligible sender. Pause and review mailboxes.");
    if (!row.due && !demo) return result("review", "No due date. Pause and review this campaign.");
    if (row.due && row.due > now) return result("waiting", "Scheduled for later");
    if (!window.open) return result("waiting", "Window opens " + next);
    if (!(assigned ? assigned.available > 0 : approved.some((b) => b.available > 0)))
      return result("waiting", "No campaign slots left in the mailbox budget");
    return result("eligible", assigned ? "Follow-up with original sender" : "Ready for sender assignment");
  }
  return { explain, window, next, senders: approved.length };
}
