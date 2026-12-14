import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cwd = await mkdtemp(join(tmpdir(), "oce-compose-"));
const inspect = (overlay) => {
  const files = ["-f", "docker-compose.yml"];
  if (overlay) files.push("-f", "docker-compose." + overlay + ".yml");
  const output = execFileSync(
    "docker",
    ["compose", "--env-file", join(cwd, ".env"), ...files, "config", "--format", "json"],
    {
      env: {
        ...process.env,
        DOMAIN_NAME: "example.org",
        WORKERS_ENABLED: "false",
        TRACKING_ENABLED: "false",
      },
      encoding: "utf8",
    },
  );
  return JSON.parse(output).services;
};

try {
  execFileSync(process.execPath, [resolve("scripts/setup.mjs")], { cwd });
  const local = inspect();
  assert.equal(local.app.ports[0].host_ip, "127.0.0.1");
  assert.equal(local.app.environment.WORKERS_ENABLED, "false");
  assert.equal(local.app.depends_on.setup.condition, "service_completed_successfully");
  assert.ok(!local.postgres.ports && !local.redis.ports);
  const prod = inspect("prod");
  assert.ok(!prod.app.ports && !prod.postgres.ports && !prod.redis.ports);
  assert.equal(prod.app.environment.NEXTAUTH_URL, "https://example.org");
  assert.equal(prod.caddy.ports.length, 2);
  const dev = inspect("dev");
  for (const service of [dev.postgres, dev.redis]) assert.equal(service.ports[0].host_ip, "127.0.0.1");
  console.log("Passed local, development and HTTPS Compose configuration checks.");
} finally {
  await rm(cwd, { recursive: true });
}
