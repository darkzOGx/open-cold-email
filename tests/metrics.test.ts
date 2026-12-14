import test from "node:test";
import assert from "node:assert/strict";
import { testDatabase } from "./helpers/database";

test("campaign totals count distinct reached contacts and warmup charts use every check in the UTC period", async (t) => {
  const store = await testDatabase();
  const { prisma } = await import("../src/lib/prisma");
  t.after(async () => {
    await prisma.$disconnect();
    await store.close();
  });
  const { getCampaigns } = await import("../src/actions");
  const { campaignStats, warmupWeek } = await import("../src/lib/metrics");
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "Test" } });
  const { id: emailAccountId } = await prisma.emailAccount.create({
    data: {
      workspaceId,
      email: "a@b.test",
      smtpHost: "localhost",
      smtpPort: 587,
      smtpUser: "a",
      smtpPass: "",
      imapHost: "localhost",
      imapPort: 993,
      imapUser: "a",
    },
  });
  const { id: campaignId } = await prisma.campaign.create({
    data: {
      workspaceId,
      name: "Campaign",
      leads: { create: ["1", "2", "other"].map((id) => ({ id, email: id + "@b.test" })) },
      steps: {
        create: {
          order: 1,
          body: "Hi",
          variants: {
            create: [
              { id: "a", body: "Hi" },
              { id: "b", body: "Hello" },
            ],
          },
        },
      },
    },
  });
  await prisma.campaign.create({ data: { workspaceId, name: "Empty" } });
  const logs = [
    { leadId: "1", type: "OPENED", variantId: "a" },
    { leadId: "1", type: "OPENED", variantId: "a" },
    { leadId: "1", type: "REPLIED", variantId: "a" },
    { leadId: "1", type: "REPLIED", variantId: "a" },
    { leadId: "1", type: "SENT", variantId: "a" },
    { leadId: "1", type: "SENT" },
    { leadId: "2", type: "SENT", variantId: "b" },
    { leadId: "other", type: "OPENED" },
    { leadId: "2", type: "AUTOMATED", variantId: "b" },
    { leadId: null, type: "SENT" },
  ];
  await prisma.emailLog.createMany({ data: logs.map((row) => ({ ...row, emailAccountId, campaignId })) });
  const { totals, variants } = await campaignStats(campaignId);
  assert.deepEqual(totals.get(campaignId), {
    sent: 4,
    reached: 2,
    opened: 1,
    replied: 1,
    openRate: "50.0%",
    replyRate: "50.0%",
  });
  assert.equal(variants.get("a")?.replyRate, "100.0%");
  assert.equal(variants.get("b")?.replyRate, "0.0%");
  assert.equal((await campaignStats("missing")).totals.size, 0);
  const rows = await getCampaigns();
  assert.equal(rows.find((c) => c.name === "Empty")?.openRate, "—");
  assert.equal(rows.find((c) => c.name === "Campaign")?.sent, 4);

  const now = new Date("2026-12-14T08:00:00Z");
  const begin = new Date("2026-12-08T00:00:00Z");
  const check = (id: string, createdAt: Date) => ({
    id,
    workspaceId,
    createdAt,
    slotKey: id,
    messageId: id,
    day: 3,
    fromId: emailAccountId,
    toId: "other",
    status: "SENT",
    receivedAt: createdAt,
  });
  await prisma.warmupMessage.createMany({
    data: [
      check("old", new Date(+begin - 1)),
      check("first", begin),
      ...Array.from({ length: 110 }, (_, i) => check("c" + i, now)),
      { ...check("receipt", now), replyToId: "first" },
      { ...check("missing", now), receivedAt: null, status: "FAILED" },
      check("tomorrow", new Date("2026-12-15T00:00:00Z")),
    ],
  });
  const week = await warmupWeek(workspaceId, now);
  assert.equal(week.length, 7);
  assert.deepEqual(week[0], { date: "2026-12-08", attempts: 1, observed: 1 });
  assert.equal(week[3].attempts, 0);
  assert.deepEqual(week[6], { date: "2026-12-14", attempts: 111, observed: 110 });
  assert.equal((await warmupWeek("missing", now))[6].attempts, 0);
});
