import { DateTime } from "luxon";
import { Queue, Worker } from "bullmq";
import { prisma } from "../lib/prisma";
import { lockRecipient, mailboxBudgets } from "../lib/mailboxes";
import { deliveryKey, previousThreads, threadReferences, needsThread } from "../lib/campaign-thread";
import { stepFields } from "../lib/campaign-review";
import { fieldValue, leadVariables, replaceSpintax, replaceVariables } from "../lib/spintax";
import { isInSendingWindow, eligibleForStep } from "../lib/sending-window";
import { suppressionReason } from "../lib/suppression";
import { sendEmailViaAccount } from "../lib/email-engine";
import { escapeHtml, outgoingId, reserveMailbox, invalidMailbox, markBounce } from "../lib/delivery";
import { CAMPAIGN_QUEUE_NAME, redisConnection } from "../lib/queues";
import { campaignFooter, unsubscribeLink } from "../lib/opt-out";
import { injectTracking } from "../lib/tracking";
import { sequenceError, messageText } from "../app/campaigns/model";

type Task = { leadId: string; campaignId: string; stepOrder: number };

async function reserve({ leadId, campaignId, stepOrder }: Task, now: Date) {
  return prisma.$transaction(async (tx) => {
    if (!(await lockRecipient(tx, leadId))) return;
    const lead = await tx.lead.findUnique({ where: { id: leadId }, include: { campaign: true } });
    if (
      !lead ||
      !eligibleForStep(lead, campaignId, stepOrder) ||
      !lead.nextScheduledAt ||
      lead.nextScheduledAt > now
    )
      return;

    const { campaign } = lead;
    const defer = async (delay: number | null) => {
      await tx.lead.update({
        where: { id: leadId },
        data: {
          nextScheduledAt: delay ? new Date(now.getTime() + delay) : null,
        },
      });
    };
    if (!isInSendingWindow(campaign.schedule, DateTime.fromJSDate(now))) return defer(60_000);
    const step = await tx.campaignStep.findFirst({
      where: { campaignId, order: stepOrder },
      include: { variants: true },
    });
    if (!step || sequenceError([step], false, stepOrder)) return defer(null);
    const key = deliveryKey(campaignId, leadId, stepOrder);
    if (await tx.emailLog.findUnique({ where: { deliveryKey: key }, select: { id: true } }))
      return defer(null);
    const reason = await suppressionReason(tx, campaign.workspaceId, lead.email);
    if (reason) {
      await tx.lead.update({
        where: { id: leadId },
        data: {
          status: reason === "Bounced" ? "BOUNCED" : "UNSUBSCRIBED",
          nextScheduledAt: null,
        },
      });
      return;
    }
    // Check all the variants before making the random selection, just as
    // launch review does. A missing parent must never turn into a new send.
    const threaded = stepOrder > 1 && needsThread(step);
    const parent = threaded ? (await previousThreads(tx, campaignId, [lead])).get(leadId) : undefined;
    if (threaded && !parent) {
      await tx.campaign.update({
        where: { id: campaignId },
        data: {
          status: "PAUSED",
          pauseReason:
            "The previous message for step " +
            stepOrder +
            " is missing. Review the thread or give the follow-up a new subject.",
        },
      });
      return defer(null);
    }
    let roll = Math.random() * 100;
    const variant = step.variants.find((v) => (roll -= v.weight) < 0);
    const copy = variant ?? step;
    const variables = leadVariables(lead);
    if (stepFields(step).some((key) => !fieldValue(variables, key))) {
      await tx.campaign.update({
        where: { id: campaignId },
        data: {
          status: "PAUSED",
          pauseReason: "A required field is missing in step " + stepOrder + ". Check launch review.",
        },
      });
      return defer(null);
    }
    const escaped = Object.fromEntries(
      Object.entries(variables).map(([k, value]) => [k, escapeHtml(fieldValue(variables, k))]),
    );
    const thread = copy.subject?.trim() ? undefined : parent;
    const subject =
      thread?.subject ??
      replaceVariables(replaceSpintax(copy.subject ?? ""), variables).replace(/[\r\n]+/g, " ");
    const body = replaceVariables(replaceSpintax(copy.body), escaped);
    if (!subject.trim() || !messageText(body)) {
      // Personalization can erase an entire message. Let the operator correct the template.
      await tx.campaign.update({
        where: { id: campaignId },
        data: {
          status: "PAUSED",
          pauseReason:
            "Personalization left a blank subject or message in step " +
            stepOrder +
            ". Add fallback text before resuming.",
        },
      });
      return defer(null);
    }
    const account = await reserveMailbox(tx, campaign.workspaceId, lead.assignedAccountId, now, {
      kind: "campaign",
      campaignId,
    });
    if (!account) return defer(60_000);
    const messageId = outgoingId(account.email);
    const references = thread
      ? await threadReferences(tx, campaignId, lead.id, account.id, thread)
      : undefined;
    const log = await tx.emailLog.create({
      data: {
        deliveryKey: key,
        leadId,
        campaignId,
        emailAccountId: account.id,
        type: "PENDING",
        subject,
        bodySnippet: body,
        variantId: variant?.id,
        threadId: thread?.root ?? messageId,
        messageId,
        sentAt: now,
      },
    });
    await tx.lead.update({
      where: { id: leadId },
      data: { nextScheduledAt: null, assignedAccountId: account.id },
    });
    return {
      account,
      log,
      to: lead.email,
      subject,
      body,
      messageId,
      inReplyTo: thread?.messageId,
      references,
    };
  });
}

export async function deliverStep(task: Task, now = new Date()) {
  if (process.env.WORKERS_ENABLED !== "true" || process.env.OCE_DEMO === "1") return;
  const payload = await reserve(task, now);
  if (!payload) return;
  const { account, log, to, subject, body, messageId } = payload;
  try {
    await sendEmailViaAccount(account, {
      to,
      subject,
      messageId,
      inReplyTo: payload.inReplyTo,
      references: payload.references,
      ...campaignFooter(
        injectTracking(body, log.id),
        messageText(body),
        unsubscribeLink(account.workspaceId, to),
      ),
    });
  } catch (error) {
    const bounced = invalidMailbox(error);
    await prisma.$transaction(async (tx) => {
      await tx.emailLog.update({ where: { id: log.id }, data: { type: bounced ? "BOUNCED" : "FAILED" } });
      if (bounced) await markBounce(tx, account.workspaceId, to);
      else
        await tx.campaign.updateMany({
          where: { id: task.campaignId, status: "ACTIVE" },
          data: {
            status: "PAUSED",
            pauseReason: "Delivery could not be confirmed. Check your mailbox before resuming.",
          },
        });
    });
    if (bounced) return;
    // An SMTP disconnect can happen after acceptance. Do not replay the send.
    throw new Error("Campaign delivery needs review.");
  }

  const { leadId, campaignId, stepOrder } = task;
  await prisma.$transaction(async (tx) => {
    const sentAt = new Date();
    await tx.emailLog.update({ where: { id: log.id }, data: { type: "SENT", sentAt } });
    const next = await tx.campaignStep.findFirst({ where: { campaignId, order: stepOrder + 1 } });
    await tx.lead.updateMany({
      where: { id: leadId, campaignId, status: { in: ["PENDING", "CONTACTED"] }, currentStep: stepOrder - 1 },
      data: {
        currentStep: stepOrder,
        status: "CONTACTED",
        nextScheduledAt: next
          ? new Date(sentAt.getTime() + Math.max(60_000, next.waitDays * 86_400_000))
          : null,
      },
    });
  });
}

// Postgres owns due dates. Rebuild queued work after a Redis outage or a process restart.
export async function enqueueDue(queue: Pick<Queue<Task>, "addBulk">, now = new Date()) {
  if (process.env.WORKERS_ENABLED !== "true" || process.env.OCE_DEMO === "1") return;
  const workspace = await prisma.workspace.findFirst({ select: { id: true, deliveryPaused: true } });
  if (!workspace || workspace.deliveryPaused) return;
  const filter = { nextScheduledAt: { lte: now }, status: { in: ["PENDING", "CONTACTED"] } };
  const campaigns = await prisma.campaign.findMany({
    where: { workspaceId: workspace.id, status: "ACTIVE", leads: { some: filter } },
    select: { id: true, schedule: true, senders: { select: { emailAccountId: true } } },
  });
  const at = DateTime.fromJSDate(now);
  const open = campaigns.filter((c) => isInSendingWindow(c.schedule, at));
  if (!open.length) return;
  // Select *before* limiting. Overnight campaigns and exhausted follow-up
  // senders must not fill the first page forever. Claims still recheck all limits.
  const boxes = await mailboxBudgets(prisma, workspace.id, now);
  const available = new Set(boxes.filter((b) => b.outreachEnabled && b.available > 0).map((b) => b.id));
  const eligible = open.flatMap((c) => {
    const ids = c.senders.map((s) => s.emailAccountId).filter((id) => available.has(id));
    if (!ids.length) return [];
    return [{ campaignId: c.id, OR: [{ assignedAccountId: null }, { assignedAccountId: { in: ids } }] }];
  });
  if (!eligible.length) return;
  const due = await prisma.lead.findMany({
    where: { ...filter, OR: eligible },
    select: { id: true, campaignId: true, currentStep: true },
    orderBy: [{ currentStep: "desc" }, { nextScheduledAt: "asc" }, { id: "asc" }],
    take: 200,
  });
  if (due.length)
    await queue.addBulk(
      due.map(({ id, campaignId, currentStep }) => ({
        name: "send-email",
        data: { leadId: id, campaignId, stepOrder: currentStep + 1 },
        opts: {
          jobId: [campaignId, id, currentStep + 1].join("-"),
          removeOnComplete: true,
          removeOnFail: true,
        },
      })),
    );
}

export function startCampaignWorker() {
  const connection = redisConnection();
  const queue = new Queue<Task>(CAMPAIGN_QUEUE_NAME, {
    connection: { ...connection, maxRetriesPerRequest: 1 },
  });
  const worker = new Worker<Task>(CAMPAIGN_QUEUE_NAME, (job) => deliverStep(job.data), { connection });
  const report = () => console.error("[Campaigns] Check Redis, database and held deliveries.");
  worker.on("error", report).on("failed", report);
  queue.on("error", report);
  let active = false;
  async function recover() {
    if (active) return;
    active = true;
    try {
      await enqueueDue(queue);
    } catch {
      report();
    } finally {
      active = false;
    }
  }
  const timer = setInterval(recover, 5000);
  void recover();
  return async () => {
    clearInterval(timer);
    await Promise.all([worker.close(), queue.close()]);
  };
}
