import { simpleParser } from "mailparser";
import test from "node:test";
import assert from "node:assert/strict";
import { testDatabase } from "./helpers/database";
import { localMailbox } from "./helpers/mailbox";
import { sequenceError } from "../src/app/campaigns/model";

test("only a follow-up can inherit a subject, including in a weighted version", () => {
  const first = { subject: "Welcome", body: "First", variants: [], waitDays: 0 };
  const later = { ...first, subject: "  ", waitDays: 1 };
  assert.match(sequenceError([later]), /subject/i);
  assert.equal(sequenceError([first, later]), "");
  const variants = [
    { name: "A", subject: "", body: "More", weight: 50 },
    { name: "B", subject: "New topic", body: "Later", weight: 50 },
  ];
  assert.match(sequenceError([{ ...first, variants }]), /subject/i);
  assert.equal(sequenceError([first, { ...later, variants }]), "");
  assert.match(sequenceError([first, { ...later, body: "" }]), /message/i);
});

test("real SMTP keeps a follow-up on its actual variant and mailbox, resets on a new topic and holds missing history", async (t) => {
  const store = await testDatabase();
  const mail = await localMailbox();
  const { prisma } = await import("../src/lib/prisma");
  t.after(async () => {
    await mail.close();
    await prisma.$disconnect();
    await store.close();
  });
  const { deliverStep } = await import("../src/worker/campaign-queue");
  const { previewLead, downloadSample } = await import("../src/actions/plan");
  const { getLaunchPlan } = await import("../src/actions/mailboxes");
  const { toggleCampaignStatus } = await import("../src/actions");
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "Test" } });
  const { id: emailAccountId } = await prisma.emailAccount.create({
    data: { workspaceId, ...mail.account, outreachEnabled: true, dailyLimit: 30, replyReserve: 1 },
  });
  const { id: campaignId } = await prisma.campaign.create({
    data: {
      name: "Threaded sequence",
      workspaceId,
      schedule: { start: "00:00", end: "23:59", days: [1, 2, 3, 4, 5, 6, 7], timezone: "UTC" },
      steps: {
        create: [
          {
            order: 1,
            subject: "Hello",
            body: "Hi",
            variants: {
              create: [
                { name: "A", subject: "A · Hello {{firstName}}", weight: 50, body: "Hi" },
                { name: "B", subject: "B · An idea for {{firstName}}", weight: 50, body: "Welcome" },
              ],
            },
          },
          { order: 2, subject: "", waitDays: 1, body: "Follow up" },
          { order: 3, subject: "", waitDays: 1, body: "Another note" },
          { order: 4, subject: "A different topic", waitDays: 1, body: "Fresh topic" },
          { order: 5, subject: "", waitDays: 1, body: "About that other topic" },
        ],
      },
    },
  });
  const { id: leadId } = await prisma.lead.create({
    data: { campaignId, email: "recipient@example.org", firstName: "Avery" },
  });
  process.env.WORKERS_ENABLED = "true";
  const now = new Date();
  now.setUTCDate(now.getUTCDate() + 3);
  now.setUTCHours(11, 0, 0, 0);
  const send = async (stepOrder: number) => deliverStep({ leadId, campaignId, stepOrder }, now);
  assert.equal((await getLaunchPlan(campaignId)).invalid, "");
  await toggleCampaignStatus(campaignId, "DRAFT", [emailAccountId]);
  await send(1);
  const original = await simpleParser(mail.delivered[0]);
  assert.match(original.subject!, /^[AB] · .*Avery$/);
  assert.ok(original.messageId);
  assert.equal(original.inReplyTo, undefined);
  await prisma.lead.update({ where: { id: leadId }, data: { firstName: "Changed" } });
  const view = await previewLead(campaignId, leadId);
  assert.ok(view);
  assert.equal(view.steps[0].versions[0].replySubject, "Re: " + original.subject);
  const bytes = await downloadSample(campaignId, leadId, view.revision, 2, 0);
  assert.ok(bytes);
  const preview = await simpleParser(Buffer.from(bytes));
  assert.equal(preview.subject, "Re: " + original.subject);
  assert.equal(preview.inReplyTo, undefined);
  assert.equal(mail.delivered.length, 1);
  assert.equal((await getLaunchPlan(campaignId)).thread, 0);
  await send(2);
  const second = await simpleParser(mail.delivered[1]);
  assert.equal(second.subject, "Re: " + original.subject);
  assert.equal(second.inReplyTo, original.messageId);
  assert.deepEqual([second.references].flat(), [original.messageId]);
  await send(3);
  const third = await simpleParser(mail.delivered[2]);
  assert.equal(third.subject, second.subject);
  assert.equal(third.inReplyTo, second.messageId);
  assert.deepEqual(third.references, [original.messageId, second.messageId]);
  await send(4);
  const fourth = await simpleParser(mail.delivered[3]);
  assert.equal(fourth.subject, "A different topic");
  assert.equal(fourth.inReplyTo, undefined);
  assert.equal(fourth.references, undefined);
  await send(5);
  const last = await simpleParser(mail.delivered[4]);
  assert.equal(last.subject, "Re: A different topic");
  assert.equal(last.inReplyTo, fourth.messageId);
  assert.deepEqual([last.references].flat(), [fourth.messageId]);
  await send(5);
  assert.equal(mail.delivered.length, 5);
  // A human answer to the new topic must stay separate from the old one,
  // even though the inbox groups both messages under the same contact.
  mail.inbox.push(
    [
      "From: Avery <recipient@example.org>",
      "To: admin@example.org",
      "Subject: Re: A different topic",
      "Message-ID: <second-thread@example.org>",
      "In-Reply-To: " + last.messageId,
      "References: " + fourth.messageId + " " + last.messageId,
      "Date: " + new Date().toUTCString(),
      "",
      "Please send details.",
    ].join("\r\n"),
  );
  const { syncUnibox } = await import("../src/worker/imap-listener");
  await syncUnibox();
  const reply = await prisma.emailLog.findFirstOrThrow({ where: { leadId, type: "REPLIED" } });
  assert.equal(reply.threadId, fourth.messageId);
  const { sendReply } = await import("../src/actions");
  const stale = await sendReply(leadId, "<p>Based on an earlier reply</p>", "old-answer");
  assert.equal(stale.success, false);
  assert.equal(mail.delivered.length, 5);
  const sent = await sendReply(leadId, "<p>Here are the details</p>", reply.id);
  assert.equal(sent.success, true);
  const confirmation = await simpleParser(mail.delivered[5]);
  assert.equal(confirmation.inReplyTo, reply.messageId);
  assert.deepEqual(confirmation.references, [fourth.messageId, last.messageId, reply.messageId]);
  const sentLog = await prisma.emailLog.findFirstOrThrow({ where: { type: "MANUAL_SENT" } });
  assert.equal(sentLog.threadId, reply.threadId);
  const consumed = (await prisma.emailAccount.findFirstOrThrow()).sentToday;
  const missing = await prisma.lead.create({
    data: {
      email: "legacy@example.org",
      campaignId,
      assignedAccountId: emailAccountId,
      currentStep: 1,
      status: "CONTACTED",
      nextScheduledAt: new Date(),
    },
  });
  const held = await getLaunchPlan(campaignId);
  assert.equal(held.thread, 1);
  assert.match(held.examples[0].reason, /subject/i);
  await deliverStep({ leadId: missing.id, campaignId, stepOrder: 2 }, now);
  assert.equal(mail.delivered.length, 6);
  const stopped = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  assert.equal(stopped.status, "PAUSED");
  assert.match(stopped.pauseReason!, /thread/i);
  assert.equal((await prisma.emailAccount.findFirstOrThrow()).sentToday, consumed);
  await assert.rejects(toggleCampaignStatus(campaignId, "PAUSED", [emailAccountId]), /thread/i);
});
