"use server";

import { Prisma } from "@prisma/client";
import { validEmail, customValues, type LeadEntry } from "@/components/lead-csv";
import { excludedEmails } from "@/lib/suppression";
import { prisma } from "@/lib/prisma";
import { campaignStats, emptyStats } from "@/lib/metrics";
import { sequenceError, readSchedule, scheduleError } from "@/app/campaigns/model";
import { sendManualReply } from "@/lib/send-reply";
import { verifyMailbox } from "@/lib/email-engine";
import { demo } from "@/lib/demo";
import { reviewCampaign } from "@/lib/campaign-review";
import { lockDelivery } from "@/lib/mailboxes";
import { warmupDay } from "@/lib/sending-window";

export async function deleteLead(id: string) {
  await prisma.$transaction(async (tx) => {
    const lead = await tx.lead.findUniqueOrThrow({ where: { id }, include: { campaign: true } });
    if (["UNSUBSCRIBED", "BOUNCED"].includes(lead.status)) {
      await tx.blockedEmail.createMany({
        data: [
          {
            email: lead.email.trim().toLowerCase(),
            workspaceId: lead.campaign.workspaceId,
            reason: lead.status,
          },
        ],
        skipDuplicates: true,
      });
    }
    await tx.lead.delete({ where: { id } });
  });
  return { success: true };
}

export async function updateLeadStatus(id: string, status: string) {
  if (!["REPLIED", "COMPLETED"].includes(status)) throw new Error("Invalid conversation status.");
  await prisma.lead.update({
    where: { id, status: { in: ["REPLIED", "COMPLETED"] } },
    data: { status, remindAt: null },
  });
  return { success: true };
}

export async function getCampaigns() {
  const [campaigns, { totals }] = await Promise.all([
    prisma.campaign.findMany({
      select: { id: true, name: true, status: true, createdAt: true, _count: { select: { leads: true } } },
      orderBy: { createdAt: "desc" },
    }),
    campaignStats(),
  ]);
  return campaigns.map((c) => {
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      leads: c._count.leads,
      created: c.createdAt.toLocaleDateString("en-US"),
      ...(totals.get(c.id) ?? emptyStats),
    };
  });
}

export async function markLeadAsRead(leadId: string) {
  if (!leadId) {
    console.warn("[markLeadAsRead] Called with null/undefined leadId");
    return { success: false, error: "No leadId provided" };
  }
  try {
    await prisma.lead.update({
      where: { id: leadId },
      data: { lastReadAt: new Date() },
    });
    return { success: true };
  } catch (error) {
    console.error(`[markLeadAsRead] FAILED for leadId: ${leadId}`, error);
    return { success: false, error: String(error) };
  }
}

export async function markLeadAsUnread(leadId: string) {
  await prisma.lead.update({
    where: { id: leadId },
    data: { lastReadAt: null },
  });
  return { success: true };
}

export async function deleteEmailLog(logId: string) {
  if (!logId) {
    return { success: false, error: "No logId provided" };
  }
  try {
    await prisma.emailLog.delete({
      where: { id: logId, type: { in: ["SENT", "MANUAL_SENT", "AI_REPLY", "REPLIED", "AUTOMATED"] } },
    });
    return { success: true };
  } catch (error) {
    console.error("[deleteEmailLog] Error:", error);
    return { success: false, error: String(error) };
  }
}

export async function deleteTemplate(id: string) {
  await prisma.template.delete({ where: { id } });
  return { success: true };
}

export async function getEmailAccounts() {
  return await prisma.emailAccount.findMany({
    where: { disconnectedAt: null },
    orderBy: { email: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      provider: true,
      dailyLimit: true,
    },
  });
}

export async function addEmailAccount(data: FormData) {
  if (demo) return { error: "Account setup is disabled in the demo." };
  const read = (name: string) => String(data.get(name) ?? "");
  const email = read("email").trim().toLowerCase();
  const mailbox = {
    email,
    name: read("name").trim(),
    provider: read("provider") || "SMTP",
    smtpHost: read("smtpHost").trim(),
    smtpPort: Number(read("smtpPort")),
    smtpUser: read("smtpUser").trim(),
    smtpPass: read("smtpPass"),
    imapHost: read("imapHost").trim(),
    imapPort: Number(read("imapPort")),
    imapUser: read("imapUser").trim(),
    imapPass: read("imapPass"),
  };
  if (
    !validEmail(email) ||
    !mailbox.imapUser ||
    !mailbox.imapPass ||
    !mailbox.imapHost ||
    !Number.isInteger(mailbox.imapPort) ||
    mailbox.imapPort < 1 ||
    mailbox.imapPort > 65535
  )
    return { error: "Check the email and incoming server settings." };
  const workspace = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  const workspaceId = workspace.id;
  const existing = await prisma.emailAccount.findUnique({
    where: { workspaceId_email: { workspaceId, email } },
    select: { id: true, disconnectedAt: true },
  });
  if (existing && !existing.disconnectedAt) return { error: "This mailbox is already connected." };
  try {
    await verifyMailbox(mailbox);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Check mailbox settings." };
  }
  if (existing) {
    await prisma.emailAccount.update({
      where: { id: existing.id, disconnectedAt: { not: null } },
      data: { ...mailbox, disconnectedAt: null, imapCursor: Prisma.DbNull },
      select: { id: true },
    });
  } else {
    await prisma.emailAccount.create({ data: { ...mailbox, workspaceId }, select: { id: true } });
  }
  return { success: true };
}

export async function disconnectEmailAccount(id: string) {
  if (demo) throw new Error("Mailbox changes are disabled in the demo.");
  await prisma.$transaction(async (tx) => {
    const { id: workspaceId } = await tx.workspace.findFirstOrThrow({ select: { id: true } });
    await lockDelivery(tx, workspaceId);
    const a = await tx.emailAccount.findUniqueOrThrow({ where: { id, workspaceId } });
    const now = new Date();
    await tx.emailAccount.update({
      where: { id },
      data: {
        disconnectedAt: now,
        smtpPass: "",
        imapPass: null,
        accessToken: null,
        refreshToken: null,
        idToken: null,
        expiresAt: null,
        tokenType: null,
        outreachEnabled: false,
        warmupEnabled: false,
        warmupStartedAt: null,
        warmupBaseDay: warmupDay(a.warmupBaseDay, a.warmupStartedAt, now),
      },
      select: { id: true },
    });
  });
  return { success: true };
}

interface VariantInput {
  id?: string;
  name: string;
  subject?: string;
  body: string;
  weight: number;
}

interface StepInput {
  order: number;
  subject?: string;
  body: string;
  waitDays: number;
  enableABTest?: boolean;
  variants?: VariantInput[];
}

export async function createCampaign(data: {
  name: string;
  schedule: any;
  leads: LeadEntry[];
  steps: StepInput[];
}) {
  const workspace = await prisma.workspace.findFirst();
  if (!workspace) throw new Error("No workspace found");

  const schedule = readSchedule(data.schedule);
  const steps = data.steps.map((step, i) => ({
    ...step,
    subject: step.subject ?? "",
    order: i + 1,
    waitDays: i ? step.waitDays : 0,
    variants: (step.enableABTest ? (step.variants ?? []) : []).map((v) => ({
      ...v,
      subject: v.subject ?? "",
    })),
  }));
  if (!data.name.trim() || !schedule || scheduleError(schedule) || sequenceError(steps, true))
    throw new Error("Check the draft name, schedule and sequence.");
  return prisma.$transaction(async (tx) => {
    const emails = data.leads.map((lead) => lead.email.trim().toLowerCase());
    if (!emails.every(validEmail)) throw new Error("Check recipient email addresses.");
    if (emails.length) {
      if ((await excludedEmails(tx, workspace.id, emails)).size)
        throw new Error("Remove blocked, bounced and unsubscribed addresses before saving.");
    }
    const campaign = await tx.campaign.create({
      data: {
        workspaceId: workspace.id,
        name: data.name,
        status: "DRAFT",
        schedule,
      },
    });

    // Create steps with variants
    for (const step of steps) {
      const createdStep = await tx.campaignStep.create({
        data: {
          campaignId: campaign.id,
          order: step.order,
          subject: step.subject,
          body: step.body,
          waitDays: step.waitDays,
        },
      });

      // Create variants if A/B testing is enabled
      if (step.enableABTest && step.variants && step.variants.length > 0) {
        await tx.campaignStepVariant.createMany({
          data: step.variants.map((variant) => ({
            stepId: createdStep.id,
            name: variant.name,
            subject: variant.subject,
            body: variant.body,
            weight: variant.weight,
          })),
        });
      }
    }

    if (data.leads.length > 0) {
      await tx.lead.createMany({
        data: data.leads.map((lead) => ({
          campaignId: campaign.id,
          email: lead.email.trim().toLowerCase(),
          firstName: lead.firstName,
          lastName: lead.lastName,
          companyName: lead.companyName,
          variables: customValues(lead.variables),
          status: "PENDING",
        })),
        skipDuplicates: true,
      });
    }
    return { success: true, id: campaign.id };
  });
}

export async function updateCampaign(
  id: string,
  data: {
    name: string;
    schedule: any;
    steps: (StepInput & { id?: string })[];
  },
) {
  await prisma.$transaction(async (tx) => {
    const { workspaceId } = await tx.campaign.findUniqueOrThrow({
      where: { id },
      select: { workspaceId: true },
    });
    await lockDelivery(tx, workspaceId);
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${id} FOR UPDATE`;
    const campaign = await tx.campaign.findUniqueOrThrow({
      where: { id },
      select: {
        status: true,
        steps: {
          orderBy: { order: "asc" },
          select: { id: true, order: true, waitDays: true, variants: { select: { id: true } } },
        },
      },
    });
    const schedule = readSchedule(data.schedule);
    const steps = data.steps.map((step, index) => ({
      ...step,
      order: index + 1,
      waitDays: index ? step.waitDays : 0,
      subject: step.subject ?? "",
      variants: (step.enableABTest ? (step.variants ?? []) : []).map((v) => ({
        ...v,
        subject: v.subject ?? "",
      })),
    }));
    if (
      campaign.status !== "DRAFT" &&
      (campaign.steps.length !== steps.length ||
        campaign.steps.some(
          (step, i) => step.id !== steps[i].id || step.order !== i + 1 || step.waitDays !== steps[i].waitDays,
        ))
    ) {
      throw new Error("Step order and delays are fixed after launching.");
    }
    if (!schedule) throw new Error("Choose a schedule.");
    const error = scheduleError(schedule) || sequenceError(steps, campaign.status === "DRAFT");
    if (error || !data.name.trim()) throw new Error(error || "Enter a campaign name.");
    await tx.campaign.update({
      where: { id },
      data: {
        name: data.name.trim(),
        schedule,
        ...(campaign.status === "ACTIVE" && {
          status: "PAUSED",
          pauseReason: "Review the edited sequence and schedule before resuming.",
        }),
      },
    });

    // Keep variant identities (and their email log links) on normal edits.
    // Consume each existing ID once, scoped to its original campaign/step.
    const existing = new Map(campaign.steps.map((s) => [s.id, s]));
    for (const { id: stepId, order, waitDays, subject, body, variants } of steps) {
      const prior = stepId ? existing.get(stepId) : undefined;
      if (stepId && !prior) throw new Error("Unknown or duplicate campaign step.");
      const fields = { order, waitDays, subject, body };
      const step = prior
        ? await tx.campaignStep.update({ where: { id: prior.id }, data: fields })
        : await tx.campaignStep.create({ data: { campaignId: id, ...fields } });
      existing.delete(step.id);
      const unused = new Set(prior?.variants.map((v) => v.id));
      for (const variant of variants) {
        const fields = {
          name: variant.name,
          body: variant.body,
          subject: variant.subject,
          weight: variant.weight,
        };
        if (variant.id) {
          if (!unused.delete(variant.id)) throw new Error("Unknown or duplicate campaign variant.");
          await tx.campaignStepVariant.update({ where: { id: variant.id }, data: fields });
        } else {
          await tx.campaignStepVariant.create({ data: { stepId: step.id, ...fields } });
        }
      }
      if (unused.size) await tx.campaignStepVariant.deleteMany({ where: { id: { in: [...unused] } } });
    }
    if (existing.size) await tx.campaignStep.deleteMany({ where: { id: { in: [...existing.keys()] } } });
  });

  return { success: true };
}

export async function sendReply(leadId: string, body: string, incomingLogId: string) {
  const result = await sendManualReply({ leadId, body, incomingLogId });
  return { success: result !== "stale" };
}

export async function getThreadMessages(leadId: string) {
  const logs = await prisma.emailLog.findMany({
    where: {
      leadId,
      type: { in: ["SENT", "AI_REPLY", "REPLIED", "AUTOMATED", "MANUAL_SENT"] },
    },
    orderBy: { sentAt: "asc" },
  });

  return logs.map((log) => ({
    id: log.id,
    content: log.bodySnippet || "",
    legacy: !log.deliveryKey && !log.importKey,
    sender: ["REPLIED", "AUTOMATED"].includes(log.type) ? "them" : "us",
    automatic: log.type === "AUTOMATED",
    timestamp: log.sentAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    fullDate: log.sentAt.toISOString(),
  }));
}

export async function duplicateCampaign(id: string) {
  const { id: workspaceId } = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  const original = await prisma.campaign.findUniqueOrThrow({
    where: { id, workspaceId },
    include: { steps: { include: { variants: true } } },
  });
  // Deliberately leave recipients, sender approvals, activity and schedule state behind.
  return prisma.campaign.create({
    data: {
      workspaceId,
      name: original.name + " (copy)",
      schedule: original.schedule ?? Prisma.DbNull,
      steps: {
        create: original.steps.map(({ order, waitDays, subject, body, variants }) => ({
          order,
          waitDays,
          subject,
          body,
          variants: {
            create: variants.map((v) => ({
              name: v.name,
              subject: v.subject,
              body: v.body,
              weight: v.weight,
            })),
          },
        })),
      },
    },
    select: { id: true },
  });
}

export async function toggleCampaignStatus(id: string, currentStatus: string, selected?: string[]) {
  if (!["ACTIVE", "PAUSED", "DRAFT"].includes(currentStatus)) throw new Error("Invalid campaign state.");
  const status = currentStatus === "ACTIVE" ? "PAUSED" : "ACTIVE";
  if (status === "ACTIVE" && !demo && process.env.WORKERS_ENABLED !== "true")
    throw new Error("Campaign workers are disabled.");
  const { id: workspaceId } = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  await prisma.$transaction(
    async (tx) => {
      if (!(await lockDelivery(tx, workspaceId)) && status === "ACTIVE")
        throw new Error("Workspace delivery is paused.");
      const campaign = await tx.campaign.findUniqueOrThrow({
        where: { id, workspaceId },
        include: {
          steps: { orderBy: { order: "asc" }, include: { variants: true } },
          senders: { select: { emailAccountId: true } },
        },
      });
      if (status === "ACTIVE") {
        const ids = [...new Set(selected ?? campaign.senders.map((s) => s.emailAccountId))];
        if (!ids.length) throw new Error("Select at least one sending mailbox.");
        const available = await tx.emailAccount.count({
          where: {
            workspaceId,
            id: { in: ids },
            outreachEnabled: true,
            disconnectedAt: null,
            syncFailedAt: null,
          },
        });
        if (available !== ids.length) throw new Error("A selected mailbox is unavailable.");
        const plan = await reviewCampaign(tx, campaign);
        if (plan.invalid) throw new Error(plan.invalid);
        if (plan.thread) throw new Error("Review missing thread history before launching this sequence.");
        if (plan.overlap || plan.missing)
          throw new Error("Resolve missing fields or other campaign overlaps in launch review.");
        if (!plan.eligible) throw new Error("Add eligible leads before launching.");
        if (plan.required.some((sender) => !ids.includes(sender)))
          throw new Error("Include the original sender for each follow-up.");
        await tx.campaignMailbox.deleteMany({ where: { campaignId: id } });
        await tx.campaignMailbox.createMany({
          data: ids.map((emailAccountId) => ({ campaignId: id, emailAccountId })),
        });
      }
      const updated = await tx.campaign.updateMany({
        where: { id, status: currentStatus, updatedAt: campaign.updatedAt },
        data: { status, pauseReason: null },
      });
      if (!updated.count) throw new Error("Campaign state changed. Refresh and try again.");
      if (status === "ACTIVE" && !demo) {
        await tx.lead.updateMany({
          where: {
            campaignId: id,
            status: { in: ["PENDING", "CONTACTED"] },
            currentStep: { lt: campaign.steps.length },
            nextScheduledAt: null,
            logs: { none: { campaignId: id, type: { in: ["PENDING", "FAILED"] } } },
          },
          data: { nextScheduledAt: new Date() },
        });
      }
    },
    { timeout: 30_000 },
  );
  return { success: true, status };
}

export async function deleteCampaign(id: string) {
  await prisma.$transaction(async (tx) => {
    const campaign = await tx.campaign.findUniqueOrThrow({
      where: { id },
      select: {
        workspaceId: true,
        leads: {
          where: { status: { in: ["UNSUBSCRIBED", "BOUNCED"] } },
          select: { email: true, status: true },
        },
      },
    });
    if (campaign.leads.length)
      await tx.blockedEmail.createMany({
        data: campaign.leads.map((lead) => ({
          workspaceId: campaign.workspaceId,
          email: lead.email.trim().toLowerCase(),
          reason: lead.status,
        })),
        skipDuplicates: true,
      });
    // Delete logs associated with campaign
    await tx.emailLog.deleteMany({ where: { campaignId: id } });

    // Delete steps
    await tx.campaignStep.deleteMany({ where: { campaignId: id } });

    // Delete leads
    await tx.lead.deleteMany({ where: { campaignId: id } });

    // Finally delete campaign
    await tx.campaign.delete({ where: { id } });
  });

  return { success: true };
}

export async function triggerSync() {
  if (demo) return { success: true };
  const { syncUnibox } = await import("./worker/imap-listener");
  await syncUnibox();
  return { success: true };
}

// --- Templates ---

export async function saveTemplate(name: string, content: string) {
  const workspace = await prisma.workspace.findFirst();
  if (!workspace) throw new Error("No workspace found");

  const template = await prisma.template.create({
    data: {
      workspaceId: workspace.id,
      name,
      content,
    },
  });

  return template;
}

export async function getTemplates() {
  const workspace = await prisma.workspace.findFirst();
  if (!workspace) return [];

  return await prisma.template.findMany({
    where: { workspaceId: workspace.id },
    orderBy: { createdAt: "desc" },
  });
}
