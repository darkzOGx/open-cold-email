// An isolated, in-memory database. Never read or initialize the user's DATABASE_URL.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const require = createRequire(import.meta.url);
const port = process.env.PORT || "3000";
const host = "127.0.0.1";
const db = await PGlite.create();
const server = new PGLiteSocketServer({ db, host, port: 0, maxConnections: 8 });
let child;
try {
  const root = new URL("../prisma/migrations/", import.meta.url);
  for (const name of (await readdir(root)).filter((name) => /^20/.test(name)).sort()) {
    await db.exec(await readFile(new URL(name + "/migration.sql", root), "utf8"));
  }
  await db.exec(await readFile(new URL("./demo.sql", import.meta.url), "utf8"));
  await server.start();
  const url =
    "postgresql://postgres@" +
    server.getServerConn() +
    "/postgres?connection_limit=1&sslmode=disable&pgbouncer=true";
  console.log("Demo ready. Sample data lasts until you stop this process. Mail and workers are off.");
  child = spawn(
    process.execPath,
    [require.resolve("next/dist/bin/next"), "dev", "--hostname", host, "--port", port],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        OCE_DEMO: "1",
        WORKERS_ENABLED: "false",
        TRACKING_ENABLED: "false",
        DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
        DATABASE_URL: url,
        OCE_DEMO_URL: url,
        NEXTAUTH_SECRET: randomBytes(32).toString("hex"),
        NEXTAUTH_URL: "http://" + host + ":" + port,
        NEXT_TELEMETRY_DISABLED: "1",
        GOOGLE_CLIENT_ID: "",
        GOOGLE_CLIENT_SECRET: "",
      },
    },
  );
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => child.kill(signal));
  process.exitCode = await new Promise((resolve, reject) => {
    child.once("exit", (code) => resolve(code ?? 0));
    child.once("error", reject);
  });
} finally {
  if (child && child.exitCode === null) child.kill();
  await server.stop();
  await db.close();
}
