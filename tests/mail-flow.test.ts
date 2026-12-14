import assert from "node:assert/strict";
import test from "node:test";
import { testDatabase } from "./helpers/database";
import { localMailbox } from "./helpers/mailbox";

test("campaign launch requires an explicit eligible sender and server-side limits are shared", async () => {
  const db = await testDatabase();
  const mail = await localMailbox();
  const { prisma } = await import("../src/lib/prisma");
  const { toggleCampaignStatus } = await import("../src/actions");
  const { reserveMailbox } = await import("../src/lib/delivery");
  try {
    const { id: workspaceId } = await prisma.workspace.create({ data: { name: "sample" } });
    const create = (email: string) =>
      prisma.emailAccount.create({ data: { ...mail.account, email, workspaceId, dailyLimit: 3 } });
    const a = await create("maya@a.test"),
      b = await create("lee@b.test"),
      alias = await create("sam@a.test");
    const c = await prisma.campaign.create({
      data: {
        name: "One time",
        workspaceId,
        steps: { create: { order: 1, subject: "Hi", body: "Hello" } },
        leads: { create: { email: "contact@c.test" } },
        schedule: {
          days: [1, 2, 3, 4, 5, 6, 7],
          start: "00:00",
          end: "23:59",
          timezone: new Date().getUTCHours() === 23 ? "Asia/Tokyo" : "UTC",
        },
      },
    });
    process.env.WORKERS_ENABLED = "true";
    await assert.rejects(toggleCampaignStatus(c.id, "DRAFT"), /select.*mailbox/i);
    await assert.rejects(toggleCampaignStatus(c.id, "DRAFT", [a.id]), /eligible|unavailable/i);
    await prisma.emailAccount.updateMany({
      where: { id: { in: [a.id, alias.id] } },
      data: { outreachEnabled: true, replyReserve: 1 },
    });
    const { getLaunchPlan } = await import("../src/actions/mailboxes");
    await prisma.lead.create({ data: { email: "stop@c.test", campaignId: c.id } });
    await prisma.blockedEmail.create({ data: { email: "STOP@c.test", workspaceId } });
    const plan = await getLaunchPlan(c.id);
    assert.equal(plan.newContacts, 1);
    assert.equal(plan.suppressed, 1);
    assert.deepEqual(plan.selected, []);
    assert.equal(plan.mailboxes.filter((m) => m.outreachEnabled).length, 2);
    assert.equal(plan.mailboxes[0].available, 2);
    assert.ok(!JSON.stringify(plan).includes("fixture"));
    const { summarizeFleet } = await import("../src/lib/fleet");
    assert.equal(summarizeFleet(plan.mailboxes).available, 2, "the overview must not double count aliases");
    assert.equal(summarizeFleet(plan.mailboxes).senders, 2);
    assert.equal(summarizeFleet(plan.mailboxes).limit, 3, "the total spans enabled pools only");
    assert.equal(summarizeFleet(plan.mailboxes).reserved, 1);
    assert.equal(summarizeFleet(plan.mailboxes).used, 0);
    assert.equal(summarizeFleet([]).available, 0);
    await toggleCampaignStatus(c.id, "DRAFT", [a.id, alias.id]);
    const claim = (id: string, purpose: "campaign" | "reply" = "campaign") =>
      prisma.$transaction((tx) =>
        reserveMailbox(
          tx,
          workspaceId,
          id,
          new Date(),
          purpose === "campaign" ? { kind: purpose, campaignId: c.id } : { kind: purpose },
        ),
      );
    assert.equal(await claim(b.id), null, "non-selected accounts never take outreach");
    await prisma.emailAccount.update({ where: { id: a.id }, data: { syncFailedAt: new Date() } });
    assert.equal(await claim(a.id), null, "hold campaign attempts when replies cannot be checked");
    assert.equal(await claim(a.id, "reply"), null, "hold replies when a later opt-out might be waiting");
    const degraded = await getLaunchPlan(c.id);
    assert.deepEqual(degraded.selected, [alias.id]);
    assert.equal(summarizeFleet(degraded.mailboxes).available, 2, "a healthy alias still has capacity");
    await prisma.emailAccount.update({
      where: { id: a.id },
      data: { syncFailedAt: null, lastSyncAt: new Date() },
    });
    assert.equal((await claim(a.id))?.id, a.id);
    assert.equal((await claim(alias.id))?.id, alias.id);
    assert.equal(await claim(a.id), null, "preserve a human reply slot even under a different alias");
    assert.equal((await claim(a.id, "reply"))?.id, a.id);
    assert.equal(await claim(alias.id, "reply"), null, "hard limit includes all replies");
    await prisma.workspace.update({ where: { id: workspaceId }, data: { deliveryPaused: true } });
    await prisma.emailAccount.updateMany({ data: { sentToday: 0 } });
    assert.equal(await claim(a.id, "reply"), null);
    assert.equal(await claim(a.id), null);
  } finally {
    await prisma.$disconnect();
    await mail.close();
    await db.close();
  }
});
