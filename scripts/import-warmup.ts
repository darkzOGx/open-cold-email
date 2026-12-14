import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Prisma } from "@prisma/client";

// SQLite's datetime('now') is UTC. last_reset_date is a local calendar label.
function timestamp(value: unknown) {
  const stamp = String(value).replace(" ", "T") + "Z";
  const date = new Date(stamp);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().replace(".000Z", "Z") !== stamp)
    throw new Error("Invalid timestamp in warmup history");
  return date;
}

function address(value: unknown) {
  const email = String(value).trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || email.length > 320)
    throw new Error("Invalid email in warmup history");
  return email;
}

function* identities(db: DatabaseSync) {
  const rows = db
    .prepare(
      `SELECT i.email, s.current_day, s.last_reset_date
    FROM inboxes i LEFT JOIN warmup_state s ON i.email=s.inbox_email`,
    )
    .iterate();
  for (const row of rows) {
    const day = Number(row.current_day ?? 1);
    if (!Number.isSafeInteger(day) || day < 1 || day > 2147483647)
      throw new Error("Invalid ramp day in warmup history");
    const lastReset = String(row.last_reset_date ?? "");
    if (lastReset) timestamp(lastReset + " 00:00:00");
    yield { email: address(row.email), day, lastReset };
  }
}

function* history(db: DatabaseSync) {
  const rows = db
    .prepare(
      `
    SELECT from_email, to_email, message_id AS mid, sent_at AS at, 'CHECK' AS kind FROM send_log
    UNION ALL
    SELECT from_email, to_email, reply_message_id, replied_at, 'REPLY' FROM reply_log
  `,
    )
    .iterate();
  for (const row of rows) {
    const kind = String(row.kind);
    const sender = address(row.from_email);
    const recipient = address(row.to_email);
    if (typeof row.mid !== "string" || !row.mid.trim())
      throw new Error("Missing message ID in warmup history");
    const sourceKey = createHash("sha256")
      .update(JSON.stringify([kind, sender, recipient, row.mid.trim()]))
      .digest("hex");
    yield { sourceKey, sender, recipient, kind, at: timestamp(row.at) };
  }
}

async function apply(db: DatabaseSync) {
  const { prisma } = await import("../src/lib/prisma");
  try {
    if (process.env.WORKERS_ENABLED !== "false")
      throw new Error("Stop the sending service and set WORKERS_ENABLED=false before importing.");
    const spaces = await prisma.workspace.findMany({ select: { id: true }, take: 2 });
    if (spaces.length !== 1) throw new Error("Set up a single workspace before importing.");
    const workspaceId = spaces[0].id;
    // Update an archived date only if the incoming snapshot is at least as recent.
    for (const row of identities(db)) {
      await prisma.$executeRaw`INSERT INTO "WarmupIdentity" ("workspaceId", "email", "day", "lastReset")
        VALUES (${workspaceId}, ${row.email}, ${row.day}, ${row.lastReset})
        ON CONFLICT ("workspaceId","email") DO UPDATE SET "day"=EXCLUDED."day","lastReset"=EXCLUDED."lastReset"
        WHERE EXCLUDED."lastReset" >= "WarmupIdentity"."lastReset"`;
    }
    const batch: Prisma.WarmupHistoryCreateManyInput[] = [];
    let added = 0;
    const flush = async () => {
      if (!batch.length) return;
      added += (await prisma.warmupHistory.createMany({ data: batch, skipDuplicates: true })).count;
      batch.length = 0;
    };
    for (const row of history(db)) {
      batch.push({ workspaceId, ...row });
      if (batch.length === 500) await flush();
    }
    await flush();
    console.log(`Archived ${added} new events. No mailboxes were activated.`);
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  const [file, mode, ...extra] = process.argv.slice(2);
  if (!file || file.startsWith("-") || extra.length || (mode && !["--dry-run", "--apply"].includes(mode)))
    throw new Error("Usage: npm run import:warmup -- <copy-of-warmup.db> [--apply]");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    // Keep one consistent snapshot across validation and bounded, replayable batches.
    db.exec("PRAGMA trusted_schema=OFF; BEGIN;");
    let mailboxes = 0,
      sends = 0,
      replies = 0;
    for (const _ of identities(db)) mailboxes++;
    for (const row of history(db)) row.kind === "CHECK" ? sends++ : replies++;
    console.log(`Snapshot contains ${mailboxes} identities, ${sends} checks and ${replies} reply events.`);
    if (mode === "--apply") await apply(db);
    else console.log("Dry run complete. Add --apply to archive the validated history.");
  } finally {
    db.close();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error && !error.name.startsWith("Prisma")
      ? error.message
      : "Archive import failed. Check your database connection and migrations. It is safe to rerun.",
  );
  process.exitCode = 1;
});
