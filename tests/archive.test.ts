import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testDatabase } from "./helpers/database";

test("darkzwarmer imports a validated, read-only snapshot with no outbound side effects", async (t) => {
  const storage = await testDatabase();
  const folder = await mkdtemp(join(tmpdir(), "oce-archive-"));
  const file = join(folder, "warmup.db");
  const { prisma } = await import("../src/lib/prisma");
  t.after(async () => {
    await prisma.$disconnect();
    await storage.close();
    await rm(folder, { recursive: true });
  });
  const source = new DatabaseSync(file);
  source.exec(`
    CREATE TABLE inboxes (email TEXT PRIMARY KEY);
    CREATE TABLE warmup_state (inbox_email TEXT, current_day INTEGER, last_reset_date TEXT);
    CREATE TABLE send_log (from_email TEXT, to_email TEXT, message_id TEXT, sent_at TEXT, subject TEXT);
    CREATE TABLE reply_log (from_email TEXT, to_email TEXT, reply_message_id TEXT, replied_at TEXT);
    INSERT INTO inboxes VALUES ('Pat@Example.org'), ('ali@example.com');
    INSERT INTO warmup_state VALUES ('Pat@Example.org',39,'2026-08-15');
    INSERT INTO send_log VALUES ('Pat@Example.org','ali@example.com','<1@orig>', '2026-08-15 09:00:00','PRIVATE BODY');
    INSERT INTO reply_log VALUES ('ali@example.com','Pat@Example.org','<2@orig>', '2026-08-15 11:15:03');
  `);
  source.close();
  const before = await readFile(file);
  const run = (apply: boolean, workers = false) =>
    promisify(execFile)(
      process.execPath,
      [require.resolve("tsx/cli"), "scripts/import-warmup.ts", file, ...(apply ? ["--apply"] : [])],
      {
        env: { ...process.env, DATABASE_URL: apply ? storage.url : "", WORKERS_ENABLED: String(workers) },
      },
    );
  const plan = (await run(false)).stdout;
  assert.match(plan, /2 identities.*1 check.*1 reply/);
  assert.doesNotMatch(plan, /example|PRIVATE|orig/);
  const w = await prisma.workspace.create({ data: { name: "Test" } });
  await assert.rejects(run(true, true), /WORKERS_ENABLED/);
  assert.equal(await prisma.warmupIdentity.count(), 0);
  await run(true);
  await run(true);
  assert.deepEqual(before, await readFile(file));
  const identities = await prisma.warmupIdentity.findMany({ orderBy: { email: "asc" } });
  assert.equal(identities.length, 2);
  assert.deepEqual(identities[1], {
    workspaceId: w.id,
    email: "pat@example.org",
    day: 39,
    lastReset: "2026-08-15",
  });
  const events = await prisma.warmupHistory.findMany({ orderBy: { at: "asc" } });
  assert.deepEqual(
    events.map((e) => [e.kind, e.at.toISOString()]),
    [
      ["CHECK", "2026-08-15T09:00:00.000Z"],
      ["REPLY", "2026-08-15T11:15:03.000Z"],
    ],
  );
  assert.equal(await prisma.emailAccount.count(), 0);
  assert.equal(await prisma.warmupMessage.count(), 0);
  assert.equal(await prisma.emailLog.count(), 0);
  const { GET } = await import("../src/app/mailboxes/history/route");
  const csv = await GET();
  assert.equal(csv.headers.get("Cache-Control"), "private, no-store");
  assert.match(await csv.text(), /ali@example.com,pat@example.org,REPLY,2026-08-15T11:15:03.000Z/);

  const malformed = new DatabaseSync(file);
  malformed.exec(`
    INSERT INTO inboxes VALUES ('new@example.com');
    INSERT INTO reply_log VALUES ('ali@example.com','Pat@Example.org','<3@orig>','2026-02-31 01:02:03');
  `);
  malformed.close();
  await assert.rejects(run(true), /Invalid timestamp/);
  assert.equal(await prisma.warmupIdentity.count(), 2, "the last malformed row prevents all writes");
});
