import assert from "node:assert/strict";
import test from "node:test";
import { testDatabase } from "./helpers/database";

test("closed windows and exhausted senders cannot crowd an open campaign out of the queue", async (t) => {
  const store = await testDatabase();
  const { prisma } = await import("../src/lib/prisma");
  const { enqueueDue } = await import("../src/worker/campaign-queue");
  const { updateCampaign } = await import("../src/actions");
  t.after(async () => {
    await prisma.$disconnect();
    await store.close();
  });
  const now = new Date("2026-12-14T14:00:00Z");
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "Office" } });
  const mailbox = (id: string, sentToday: number) =>
    prisma.emailAccount.create({
      data: {
        id,
        workspaceId,
        email: id + "@company.test",
        smtpHost: "localhost",
        smtpPort: 587,
        smtpUser: id,
        smtpPass: "",
        imapHost: "localhost",
        imapPort: 993,
        imapUser: id,
        sentToday,
        lastSentAt: now,
        outreachEnabled: true,
        dailyLimit: 3,
        replyReserve: 1,
      },
    });
  await mailbox("full", 2);
  await mailbox("available", 0);
  const create = async (name: string, start: string, senders: string[]) =>
    prisma.campaign.create({
      data: {
        workspaceId,
        name,
        status: "ACTIVE",
        schedule: { days: [1], start, end: "17:00", timezone: "UTC" },
        senders: { create: senders.map((emailAccountId) => ({ emailAccountId })) },
        steps: { create: [1, 2].map((order) => ({ order, subject: name, body: "Hi" })) },
      },
      include: { steps: { orderBy: { order: "asc" } } },
    });
  const late = await create("Later", "16:00", ["available"]);
  const full = await create("Reserve only", "13:00", ["full"]);
  const early = await create("Open", "13:00", ["available", "full"]);
  await prisma.lead.createMany({
    data: Array.from({ length: 210 }, (_, i) => ({
      email: i + "@early.test",
      campaignId: i % 2 ? late.id : full.id,
      currentStep: 1,
      status: "CONTACTED",
      assignedAccountId: i % 2 ? "available" : "full",
      nextScheduledAt: new Date(0),
    })),
  });
  const due = async (id: string, assignedAccountId: string | null, nextScheduledAt = now) =>
    prisma.lead.create({
      data: {
        id,
        campaignId: early.id,
        email: id + "@open.test",
        assignedAccountId,
        currentStep: assignedAccountId ? 1 : 0,
        status: assignedAccountId ? "CONTACTED" : "PENDING",
        nextScheduledAt,
      },
    });
  await due("aa-full", "full", new Date(0));
  await due("a-new", null);
  await due("z-follow", "available");
  await due("future", null, new Date(now.getTime() + 1000));
  process.env.WORKERS_ENABLED = "true";
  const run = async () => {
    const ids: string[] = [];
    await enqueueDue(
      {
        addBulk: async (jobs) => {
          ids.push(...jobs.map((j) => j.data.leadId));
          return [];
        },
      },
      now,
    );
    return ids;
  };
  assert.deepEqual(await run(), ["z-follow", "a-new"]);
  await prisma.workspace.update({ where: { id: workspaceId }, data: { deliveryPaused: true } });
  assert.deepEqual(await run(), []);
  await prisma.workspace.update({ where: { id: workspaceId }, data: { deliveryPaused: false } });
  await updateCampaign(early.id, {
    name: "Edited",
    schedule: early.schedule,
    steps: early.steps.map((step) => ({
      id: step.id,
      order: step.order,
      waitDays: step.waitDays,
      subject: "Hello",
      body: "Hi {{location}}",
    })),
  });
  assert.equal((await prisma.campaign.findUniqueOrThrow({ where: { id: early.id } })).status, "PAUSED");
  assert.deepEqual(await run(), []);
});
