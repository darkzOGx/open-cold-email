import assert from "node:assert/strict";
import test from "node:test";
import { testDatabase } from "./helpers/database";
import { localMailbox } from "./helpers/mailbox";
import { simpleParser } from "mailparser";

test("warmup only sends within opted-in accounts, observes IMAP before replying and isolates analytics", async () => {
  const db = await testDatabase();
  const sent = await localMailbox(),
    peer = await localMailbox();
  const { prisma } = await import("../src/lib/prisma");
  try {
    const { id: workspaceId } = await prisma.workspace.create({ data: { name: "sample" } });
    const account = (fixture: typeof sent, email: string) =>
      prisma.emailAccount.create({
        data: { ...fixture.account, workspaceId, email, imapUser: email, smtpUser: email, dailyLimit: 5 },
      });
    const a = await account(sent, "alex@a.test");
    const b = await account(peer, "maya@b.test");
    assert.equal(a.outreachEnabled, false);
    const { runWarmupCycle } = await import("../src/worker/warmup");
    const { syncUnibox } = await import("../src/worker/imap-listener");
    const { saveMailboxPolicy } = await import("../src/actions/mailboxes");
    const policy = {
      warmupEnabled: true,
      outreachEnabled: false,
      dailyLimit: 5,
      warmupCap: 2,
      replyReserve: 0,
      controlled: true,
    };
    const start = new Date("2027-02-01T08:00:00Z");
    const step = (m: number) => new Date(start.getTime() + 60_000 * m);
    assert.ok((await saveMailboxPolicy(a.id, { ...policy, controlled: false })).error);
    assert.ok((await saveMailboxPolicy(a.id, { ...policy, dailyLimit: -1 })).error);
    assert.equal((await saveMailboxPolicy(a.id, policy)).error, undefined);
    process.env.WORKERS_ENABLED = "true";
    await runWarmupCycle(start);
    assert.equal(sent.delivered.length, 0, "a lone sender has no eligible peer");
    assert.equal((await saveMailboxPolicy(b.id, policy)).error, undefined);
    process.env.WORKERS_ENABLED = "false";
    await runWarmupCycle(start);
    assert.equal(sent.delivered.length, 0);
    process.env.WORKERS_ENABLED = "true";
    await Promise.all([runWarmupCycle(start), runWarmupCycle(start)]);
    assert.deepEqual([sent.delivered.length, peer.delivered.length], [1, 1]);
    const message = await simpleParser(sent.delivered[0]);
    assert.equal(message.to && !Array.isArray(message.to) && message.to.value[0].address, "maya@b.test");
    await runWarmupCycle(step(45));
    assert.equal(peer.delivered.length, 1, "an unobserved send cannot create a synthetic reply");
    peer.inbox.push(sent.delivered[0].replaceAll("alex@a.test", "stranger@c.test"));
    await syncUnibox();
    assert.equal(await prisma.warmupMessage.count({ where: { receivedAt: { not: null } } }), 0);
    peer.inbox.push(sent.delivered[0], sent.delivered[0]);
    await syncUnibox();
    const record = await prisma.warmupMessage.findUniqueOrThrow({ where: { messageId: message.messageId! } });
    assert.ok(record.receivedAt);
    await prisma.warmupMessage.update({ where: { id: record.id }, data: { receivedAt: step(45) } });
    await runWarmupCycle(step(46));
    assert.equal(peer.delivered.length, 1);
    await runWarmupCycle(step(80));
    await runWarmupCycle(step(81));
    assert.equal(peer.delivered.length, 2);
    assert.equal((await simpleParser(peer.delivered[1])).inReplyTo, message.messageId);
    assert.equal(await prisma.emailLog.count(), 0);
    assert.equal(await prisma.lead.count(), 0);
    await prisma.blockedEmail.create({ data: { email: b.email, workspaceId } });
    await runWarmupCycle(step(370));
    assert.equal(sent.delivered.length, 1, "suppression applies to checks too");
    await prisma.emailAccount.update({ where: { id: a.id }, data: { warmupEnabled: false } });
    await runWarmupCycle(step(24 * 60));
    assert.equal(sent.delivered.length, 1);
  } finally {
    await prisma.$disconnect();
    await sent.close();
    await peer.close();
    await db.close();
  }
});
