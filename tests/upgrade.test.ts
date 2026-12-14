import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { promisify } from "node:util";
import { testDatabase } from "./helpers/database";
import { decryptField, envelope } from "../src/lib/secrets";

test("historical migrations preserve data, hold live work, convert stored credentials once and reject a wrong key", async () => {
  const storage = await testDatabase({ legacy: true });
  const { db } = storage;
  try {
    await db.exec(`
      INSERT INTO "Workspace" (id, name, "updatedAt") VALUES ('w','Existing',now());
      INSERT INTO "EmailAccount" (id,"workspaceId",email,"smtpHost","smtpPort","smtpUser","smtpPass","imapHost","imapPort","imapUser","imapPass","refreshToken")
        VALUES ('account','w','User@Example.org','127.0.0.1',1,'user','abc','127.0.0.1',2,'user','def','ghi');
      INSERT INTO "Campaign" (id,name,"workspaceId",status,"updatedAt") VALUES ('c','Campaign','w','ACTIVE',now());
      INSERT INTO "ReplyGuyConfig" (id,"workspaceId",enabled,"anthropicApiKey","updatedAt") VALUES ('r','w',true,'secret',now());
      INSERT INTO "SenderConfig" (id,"workspaceId","smtpHost","smtpPass","smtpUser","fromEmail","updatedAt")
        VALUES ('s','w','127.0.0.1','password','user','user@example.org',now());
      INSERT INTO "SenderTemplate" (id,"workspaceId",name,subject,body,"updatedAt") VALUES ('t','w','Template','Hi','Welcome',now());
      INSERT INTO "SenderLeadGroup" (id,"workspaceId",name,"updatedAt") VALUES ('g','w','Group',now());
      INSERT INTO "SenderCampaign" (id,"workspaceId",name,"templateId","leadGroupId",status,"updatedAt") VALUES ('sc','w','Running','t','g','RUNNING',now());
      INSERT INTO "SenderLog" (id,"campaignId",email,status) VALUES ('log','sc','contact@example.org','SENT');
    `);
    await db.exec(await readFile("prisma/migrations/20261213000100_delivery/migration.sql", "utf8"));
    // Simulate the last darkzBOX schema with live work and a saved Sender group.
    await db.exec(`
      UPDATE "Campaign" SET status='ACTIVE';
      UPDATE "EmailAccount" SET "warmupEnabled"=true;
      UPDATE "ReplyGuyConfig" SET enabled=true;
      UPDATE "SenderTemplate" SET body='Hello {{firstName}} from {{company}}';
      INSERT INTO "SenderLead"(id,"groupId",email,"firstName",company) VALUES
        ('a','g','CONTACT@example.org','Sent','Already'),
        ('b','g','New@example.org','Alex','Studio'),
        ('c','g','BLOCKED@example.org','Evan','Block'),
        ('d','g','uncertain@example.org','Sam','Held');
      INSERT INTO "SenderLog" (id,"campaignId",email,status)
        VALUES ('uncertain','sc','uncertain@example.org','IN_FLIGHT');
      INSERT INTO "BlockedEmail" (id,"workspaceId",email,reason) VALUES ('block','w','blocked@example.org','Original note');
      INSERT INTO "Lead" (id,"campaignId",email,status,"updatedAt") VALUES
        ('unsub','c','OptOut@example.org','UNSUBSCRIBED',now()),
        ('bounce','c','bounce@example.org','BOUNCED',now()),
        ('already','c','BLOCKED@example.org','BOUNCED',now()),
        ('active','c','active@example.org','CONTACTED',now());
      INSERT INTO "EmailLog"(id,"campaignId","emailAccountId",type,"deliveryKey")
        VALUES ('old-reply','c','account','SENT','reply:example');
    `);
    for (const name of (await readdir("prisma/migrations"))
      .filter((n) => /^20/.test(n) && n > "20261213000100_delivery")
      .sort())
      await db.exec(await readFile("prisma/migrations/" + name + "/migration.sql", "utf8"));
    const run = (key = process.env.DATA_ENCRYPTION_KEY) =>
      promisify(execFile)(process.execPath, [require.resolve("tsx/cli"), "prisma/seed.ts"], {
        env: { ...process.env, DATA_ENCRYPTION_KEY: key },
      });
    await run();
    async function snapshot() {
      return (
        await db.query<Record<string, string>>(`
        SELECT w.name, c.status, s."attemptedToday", sc.status AS legacy, a.email,
          a."smtpPass", a."imapPass", a."refreshToken", r.enabled, r."anthropicApiKey", s."smtpPass" AS sender
        FROM "Workspace" w, "Campaign" c, "SenderConfig" s, "SenderCampaign" sc, "EmailAccount" a, "ReplyGuyConfig" r
      `)
      ).rows[0];
    }
    const row = await snapshot();
    assert.equal(row.name, "Existing");
    assert.equal(row.email, "user@example.org");
    assert.equal(row.status, "PAUSED");
    assert.equal(row.legacy, "FAILED");
    assert.equal(row.enabled, false);
    assert.equal(row.attemptedToday, 1);
    for (const field of ["smtpPass", "imapPass", "refreshToken", "anthropicApiKey", "sender"])
      assert.ok(row[field].startsWith(envelope));
    assert.equal(decryptField("EmailAccount.imapPass", row.imapPass), "def");
    assert.throws(() => decryptField("EmailAccount.smtpPass", row.imapPass));
    await run();
    assert.deepEqual(await snapshot(), row);
    await assert.rejects(run(randomBytes(32).toString("base64")));
    assert.deepEqual(await snapshot(), row);
    const { prisma } = await import("../src/lib/prisma");
    try {
      const account = await prisma.emailAccount.findUniqueOrThrow({ where: { id: "account" } });
      assert.equal(account.outreachEnabled || account.warmupEnabled, false);
      assert.deepEqual(
        await prisma.blockedEmail.findMany({
          orderBy: { email: "asc" },
          select: { email: true, reason: true },
        }),
        [
          { email: "blocked@example.org", reason: "Original note" },
          { email: "bounce@example.org", reason: "BOUNCED" },
          { email: "optout@example.org", reason: "UNSUBSCRIBED" },
        ],
      );
      assert.equal((await prisma.emailLog.findFirstOrThrow()).type, "MANUAL_SENT");
      const { recoverSenderDraft } = await import("../src/actions/legacy");
      await assert.rejects(recoverSenderDraft("bogus", "g"), /unavailable/);
      const restored = await recoverSenderDraft("t", "g");
      assert.equal(restored.added, 1);
      assert.equal(restored.excluded, 3);
      const draft = await prisma.campaign.findUniqueOrThrow({
        where: { id: restored.id },
        include: { steps: true, leads: true, senders: true },
      });
      assert.equal(draft.status, "DRAFT");
      assert.deepEqual(draft.senders, []);
      assert.equal(draft.steps[0].body, "Hello {{firstName}} from {{companyName}}");
      assert.equal(draft.leads[0].email, "new@example.org");
      assert.equal(draft.leads[0].nextScheduledAt, null);
      assert.equal((await recoverSenderDraft("t", "g")).id, restored.id);
      assert.equal(await prisma.senderLead.count(), 4);
      assert.equal(await prisma.senderLog.count(), 2);
      assert.equal(await prisma.campaign.count(), 2);
    } finally {
      await prisma.$disconnect();
    }
  } finally {
    await storage.close();
  }
});
