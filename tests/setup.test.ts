import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { parseEnv, promisify } from "node:util";

test("setup writes new installation credentials once and keeps all outbound services off", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "oce-setup-"));
  t.after(() => rm(cwd, { recursive: true }));
  const run = () => promisify(execFile)(process.execPath, [resolve("scripts/setup.mjs")], { cwd });
  const result = await run();
  const file = join(cwd, ".env");
  const initial = await readFile(file, "utf8");
  const values = parseEnv(initial);
  assert.equal(values.NEXTAUTH_URL, "http://localhost:3000");
  assert.equal(values.WORKERS_ENABLED, "false");
  assert.equal(values.TRACKING_ENABLED, "false");
  assert.equal(values.GOOGLE_CLIENT_SECRET, "");
  assert.ok(values.DATABASE_URL && values.DATA_ENCRYPTION_KEY);
  assert.equal(Buffer.from(values.DATA_ENCRYPTION_KEY, "base64").length, 32);
  const secrets = [
    values.DATA_ENCRYPTION_KEY,
    values.NEXTAUTH_SECRET,
    values.ADMIN_PASSWORD,
    values.POSTGRES_PASSWORD,
  ];
  assert.equal(new Set(secrets).size, 4);
  for (const key of secrets) {
    assert.ok(key && key.length >= 32);
    assert.ok(!result.stdout.includes(key) && !result.stderr.includes(key));
  }
  assert.equal(new URL(values.DATABASE_URL).password, values.POSTGRES_PASSWORD);
  assert.match(new URL(values.DATABASE_URL).pathname, /open_cold_email/);
  await assert.rejects(run(), /already exists/);
  assert.equal(await readFile(file, "utf8"), initial);
});
