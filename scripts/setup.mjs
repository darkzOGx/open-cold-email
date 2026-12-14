import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const template = await readFile(new URL("../.env.example", import.meta.url), "utf8");
const credentials = {
  POSTGRES_PASSWORD: randomBytes(24).toString("hex"),
  ADMIN_PASSWORD: randomBytes(24).toString("base64url"),
  NEXTAUTH_SECRET: randomBytes(32).toString("base64"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
};
let configuration = template.replace("REPLACE_WITH_POSTGRES_PASSWORD", credentials.POSTGRES_PASSWORD);
for (const [name, value] of Object.entries(credentials)) {
  const blank = name + '=""';
  if (!configuration.includes(blank)) throw new Error("Missing configuration field " + name);
  configuration = configuration.replace(blank, name + '="' + value + '"');
}
try {
  await writeFile(".env", configuration, { encoding: "utf8", flag: "wx", mode: 0o600 });
  console.log(
    "Created .env. Keep it private and back it up. Sign in with ADMIN_USERNAME and ADMIN_PASSWORD from that file.",
  );
  console.log("Start the app with docker compose up -d --build --wait");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.error(".env already exists. Left your credentials unchanged.");
  process.exitCode = 1;
}
