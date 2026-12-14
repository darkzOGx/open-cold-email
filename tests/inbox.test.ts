import assert from "node:assert/strict";
import test from "node:test";
import { testDatabase } from "./helpers/database";
import { localMailbox } from "./helpers/mailbox";

test("inbox pages preserve ties and support search, outcomes, and reminders scoped to a real conversation", async (t) => {
  const storage = await testDatabase();
  const mail = await localMailbox();
  const { prisma } = await import("../src/lib/prisma");
  t.after(async () => {
    await prisma.$disconnect();
    await storage.close();
    await mail.close();
  });
  const { getInboxPage, setReminder, setOutcome, suggestReply } = await import("../src/actions/inbox");
  const { updateLeadStatus } = await import("../src/actions");
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "Fixture" } });
  const { id: emailAccountId } = await prisma.emailAccount.create({
    data: { ...mail.account, workspaceId, outreachEnabled: true },
  });
  const { id: campaignId } = await prisma.campaign.create({ data: { name: "Pilot", workspaceId } });
  const rows = Array.from({ length: 47 }, (_, i) => ({
    id: "lead-" + i,
    campaignId,
    email: "case" + i + "@example.org",
    status: "REPLIED",
    lastReadAt: null,
  }));
  await prisma.lead.createMany({ data: rows });
  const sentAt = new Date(Date.now() - 10_000);
  await prisma.emailLog.createMany({
    data: rows.map(({ id }) => ({
      id: "reply-" + id,
      leadId: id,
      campaignId,
      emailAccountId,
      type: "REPLIED",
      subject: "Welcome",
      bodySnippet: id === "lead-4" ? "A reply " + "x".repeat(260) + " Unique query 100%" : "Morning",
      sentAt,
    })),
  });
  const first = await getInboxPage();
  assert.equal(first.total, 47);
  assert.equal(first.threads.length, 40);
  assert.ok(first.next);
  const second = await getInboxPage({ after: first.next });
  assert.equal(new Set([...first.threads, ...second.threads].map((t) => t.id)).size, 47);
  assert.equal(second.next, null);
  assert.equal((await getInboxPage({ search: "100%" })).total, 1);
  assert.equal((await getInboxPage({ search: "_" })).total, 0);
  assert.equal((await getInboxPage({ search: "unique QUERY" })).threads[0].id, "lead-4");
  assert.equal((await getInboxPage({ campaign: "other" })).total, 0);
  assert.equal((await getInboxPage({ mailbox: emailAccountId })).total, 47);
  const id = rows[1].id;
  const incoming = "reply-" + id;
  await setOutcome(id, "INTERESTED");
  await assert.rejects(setOutcome(id, "HACK"), /outcome/);
  assert.equal((await getInboxPage({ outcome: "INTERESTED" })).threads[0].id, id);
  assert.equal((await getInboxPage({ tab: "Due" })).total, 0);
  const future = new Date(Date.now() + 3600_000).toISOString();
  await setReminder(id, incoming, future);
  await assert.rejects(setReminder(id, "stale", future), /changed/);
  await assert.rejects(setReminder(id, incoming, "invalid"), /time/);
  assert.equal((await getInboxPage({ scheduled: true })).total, 1);
  await prisma.lead.update({ where: { id }, data: { remindAt: new Date(0) } });
  const due = await getInboxPage({ tab: "Due" });
  assert.equal(due.total, 1);
  assert.equal(due.threads[0].id, id);
  await updateLeadStatus(id, "COMPLETED");
  assert.equal((await getInboxPage({ tab: "Due" })).total, 0);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id } })).remindAt, null);
  await updateLeadStatus(id, "REPLIED");

  assert.match((await suggestReply(id, incoming)).error ?? "", /key/i);
  await prisma.replyGuyConfig.create({
    data: { workspaceId, enabled: false, anthropicApiKey: "fixture", businessContext: "Team context" },
  });
  const sends = t.mock.method(globalThis, "fetch", async (_: string, options: RequestInit) => {
    const payload = JSON.parse(String(options.body));
    assert.deepEqual(JSON.parse(payload.messages[0].content), { subject: "Welcome", body: "Morning" });
    assert.match(payload.system, /Team context/);
    return Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: "Thanks <Pat>" }] });
  });
  assert.equal((await suggestReply(id, incoming)).draft, "Thanks <Pat>");
  assert.equal(mail.delivered.length, 0, "draft review is independent of automatic sending");
  assert.equal(await prisma.emailLog.count(), rows.length);
  assert.ok((await suggestReply(id, "stale")).error);
  await prisma.blockedEmail.create({ data: { workspaceId, email: rows[1].email } });
  assert.ok((await suggestReply(id, incoming)).error);
  assert.equal(sends.mock.callCount(), 1);
  assert.equal(
    (await getInboxPage({ lead: id })).threads[0].replyUnavailable,
    "This address cannot receive replies.",
  );
});
