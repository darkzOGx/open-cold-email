import test from "node:test";
import assert from "node:assert/strict";
import { simpleParser } from "mailparser";
import { testDatabase } from "./helpers/database";
import { localMailbox } from "./helpers/mailbox";

test("every HTTPS campaign offers a tamper-resistant opt-out even with tracking off and after deletion", async (t) => {
  const db = await testDatabase();
  const mail = await localMailbox();
  const { prisma } = await import("../src/lib/prisma");
  t.after(async () => {
    await prisma.$disconnect();
    await mail.close();
    await db.close();
  });
  const { deliverStep } = await import("../src/worker/campaign-queue");
  process.env.NEXTAUTH_URL = "https://outreach.example.org";
  process.env.WORKERS_ENABLED = "true";
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "Studio" } });
  const { id: emailAccountId } = await prisma.emailAccount.create({
    data: { ...mail.account, workspaceId, outreachEnabled: true },
  });
  const at = new Date("2026-01-12T12:00:00Z");
  const email = "optout@example.com";
  const campaign = await prisma.campaign.create({
    data: {
      workspaceId,
      name: "Pilot",
      status: "ACTIVE",
      schedule: { days: [1], start: "10:00", end: "15:00", timezone: "UTC" },
      senders: { create: { emailAccountId } },
      steps: { create: { order: 1, subject: "Welcome", body: "<p>Hello Pat</p>" } },
      leads: { create: { email, nextScheduledAt: new Date(0) } },
    },
    include: { leads: true },
  });
  const leadId = campaign.leads[0].id;
  await deliverStep({ leadId, campaignId: campaign.id, stepOrder: 1 }, at);
  assert.equal(mail.delivered.length, 1);
  const letter = await simpleParser(mail.delivered[0]);
  const header = (key: string) => letter.headerLines.find((h) => h.key === key)?.line;
  assert.match(header("list-unsubscribe-post") || "", /List-Unsubscribe=One-Click/);
  const url = header("list-unsubscribe")?.match(/<(https:\/\/[^>]+)>/)?.[1];
  assert.ok(url && url.startsWith("https://outreach.example.org/unsubscribe?"));
  assert.ok(!url.includes(email));
  assert.ok(letter.html && letter.html.includes(url) && !letter.html.includes("/api/track/"));
  assert.ok(letter.text?.includes(url));
  const { GET, POST } = await import("../src/app/unsubscribe/route");
  const landing = await GET(new Request(url));
  assert.equal(landing.status, 200);
  assert.ok(!(await landing.text()).includes(email));
  const command = new URLSearchParams({ "List-Unsubscribe": "One-Click" });
  const post = (endpoint: string, body: BodyInit = command) =>
    POST(new Request(endpoint, { method: "POST", body }));
  assert.equal((await post(url + "x")).status, 400);
  assert.equal((await post(url, new URLSearchParams({ other: "1" }))).status, 400);
  assert.equal(await prisma.blockedEmail.count(), 0);
  const other = await prisma.campaign.create({
    data: {
      workspaceId,
      name: "Later",
      leads: { create: { email: email.toUpperCase(), nextScheduledAt: new Date() } },
    },
  });
  await prisma.lead.delete({ where: { id: leadId } });
  assert.equal((await post(url)).status, 200);
  const form = new FormData();
  form.set("List-Unsubscribe", "One-Click");
  assert.equal((await post(url, form)).status, 200);
  assert.equal(await prisma.blockedEmail.count(), 1);
  const lead = await prisma.lead.findFirstOrThrow({ where: { campaignId: other.id } });
  assert.equal(lead.status, "UNSUBSCRIBED");
  assert.equal(lead.nextScheduledAt, null);
  assert.equal(await prisma.emailLog.count({ where: { type: "CLICKED" } }), 0);
});
