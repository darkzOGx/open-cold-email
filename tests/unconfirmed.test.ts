import assert from "node:assert/strict";
import test from "node:test";
import { testDatabase } from "./helpers/database";
import { localMailbox } from "./helpers/mailbox";

test("an exact reply to an uncertain attempt reaches Unibox or suppression without authorizing a retry", async (t) => {
  const store = await testDatabase();
  const mail = await localMailbox();
  const { prisma } = await import("../src/lib/prisma");
  t.after(async () => {
    await mail.close();
    await prisma.$disconnect();
    await store.close();
  });
  const { syncUnibox } = await import("../src/worker/imap-listener");
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "Test" } });
  const { id: emailAccountId } = await prisma.emailAccount.create({ data: { ...mail.account, workspaceId } });
  const { id: campaignId } = await prisma.campaign.create({
    data: { name: "In review", workspaceId, status: "PAUSED" },
  });
  for (const id of ["asked", "stop", "private", "recent"]) {
    await prisma.lead.create({
      data: { id, email: id + "@example.org", campaignId, assignedAccountId: emailAccountId },
    });
    const pending = id === "stop" || id === "recent";
    await prisma.emailLog.create({
      data: {
        id,
        leadId: id,
        emailAccountId,
        campaignId,
        type: pending ? "PENDING" : "FAILED",
        deliveryKey: JSON.stringify([campaignId, id, 1]),
        sentAt: new Date(Date.now() - (id === "recent" ? 1000 : 900_000)),
        messageId: "<" + id + "@example.org>",
        subject: "=Quarterly report, " + id,
        bodySnippet: "Body stays private",
      },
    });
  }

  function reply(from: string, parent: string, id: string, text: string, offset = 0) {
    return [
      "From: " + from + "@example.org",
      "To: admin@example.org",
      "Date: " + new Date(Date.now() + offset).toUTCString(),
      "Message-ID: <" + id + "@reply.example.org>",
      ...(parent ? ["In-Reply-To: <" + parent + "@example.org>"] : []),
      "Subject: Update",
      "",
      text,
    ].join("\r\n");
  }
  mail.inbox.push(
    reply("private", "", "no-parent", "Unrelated personal mail"),
    reply("private", "asked", "wrong-person", "unsubscribe"),
    reply("private", "private", "too-old", "unsubscribe", -3600000),
    reply("private", "unknown", "wrong-topic", "unsubscribe"),
    reply("asked", "asked", "question", "Could you explain?"),
    reply("asked", "asked", "question", "Could you explain?"),
    reply("stop", "stop", "stop", "Please unsubscribe me."),
  );
  await syncUnibox();
  await syncUnibox();
  const status = async (id: string) => (await prisma.lead.findUniqueOrThrow({ where: { id } })).status;
  assert.equal(await status("asked"), "REPLIED");
  assert.equal(await status("stop"), "UNSUBSCRIBED");
  assert.equal(await status("private"), "PENDING");
  assert.deepEqual(await prisma.blockedEmail.findMany({ select: { email: true } }), [
    { email: "stop@example.org" },
  ]);
  assert.equal(await prisma.emailLog.count({ where: { type: "REPLIED" } }), 2);
  mail.inbox.push(
    reply("asked", "question", "second", "And one more thing", 2000).replace(
      "<question@example.org>",
      "<question@reply.example.org>",
    ),
    reply("asked", "", "unrelated", "A private message", 3000),
  );
  await syncUnibox();
  assert.equal(await prisma.emailLog.count({ where: { type: "REPLIED" } }), 3);
  const next = await prisma.emailLog.findFirstOrThrow({ where: { messageId: "<second@reply.example.org>" } });
  assert.equal(next.threadId, "<asked@example.org>");
  assert.equal(await prisma.emailLog.count({ where: { type: "SENT" } }), 0);
  assert.equal(await prisma.emailLog.count({ where: { type: { in: ["FAILED", "PENDING"] } } }), 4);
  assert.equal(await prisma.lead.count({ where: { nextScheduledAt: { not: null } } }), 0);
  assert.equal(mail.delivered.length, 0);

  // A large export must include every older attempt while excluding a new
  // in-flight reservation. No bodies or credentials belong in this report.
  await prisma.emailLog.createMany({
    data: Array.from({ length: 501 }, (_, i) => ({
      id: "archive-" + i,
      emailAccountId,
      campaignId,
      type: "FAILED",
      sentAt: new Date(Date.now() - 3600000),
      messageId: "<archive-" + i + "@example.org>",
    })),
  });
  const { GET } = await import("../src/app/campaigns/[id]/attempts/route");
  const download = (id: string) => GET(new Request("http://localhost/"), { params: Promise.resolve({ id }) });
  assert.equal((await download("unknown")).status, 404);
  const response = await download(campaignId);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  const csv = await response.text();
  assert.equal(csv.trim().split("\n").length, 505);
  assert.match(csv, /admin@example.org,asked@example.org/);
  assert.match(csv, /"'=Quarterly report, asked"/);
  assert.match(csv, /<stop@example.org>/);
  assert.match(csv, /<archive-500@example.org>/);
  assert.doesNotMatch(csv, /recent|Body stays private|fixture|reply.example.org/);
});
