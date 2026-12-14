// Run only against a freshly created, disposable Compose project in CI.
// All credentials come from setup.mjs in the same job. No mailbox is connected.
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const phase = process.argv[2];
assert.ok(["fresh", "restart"].includes(phase), "Choose fresh or restart.");
const { ADMIN_USERNAME, ADMIN_PASSWORD, NEXTAUTH_URL } = process.env;
assert.ok(ADMIN_USERNAME && ADMIN_PASSWORD, "Generate the test configuration first.");
assert.match(NEXTAUTH_URL, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const browser = await puppeteer.launch({
  ...(process.env.PUPPETEER_EXECUTABLE_PATH
    ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH }
    : { channel: "chrome" }),
  headless: true,
  defaultViewport: { width: 1440, height: 960 },
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const local = req.url().startsWith(NEXTAUTH_URL + "/") || /^(data|blob):/.test(req.url());
    void (local ? req.continue() : req.abort());
  });
  const visit = async (path) => {
    const response = await page.goto(NEXTAUTH_URL + path, { waitUntil: "networkidle2" });
    assert.equal(response.status(), 200, "Load " + path);
  };
  const see = async (label) => {
    try {
      await page.waitForFunction((s) => document.body?.innerText.includes(s), {}, label);
    } catch {
      throw new Error("Expected " + label + " at " + new URL(page.url()).pathname);
    }
  };

  await visit("/");
  assert.equal(new URL(page.url()).pathname, "/login");
  await page.type('[name="username"]', ADMIN_USERNAME);
  await page.type('[name="password"]', ADMIN_PASSWORD);
  await Promise.all([
    page.waitForNavigation({ waitUntil: "networkidle2" }),
    page.click('button[type="submit"]'),
  ]);
  await see("Overview");
  if (phase === "fresh") await see("Set up your workspace");
  await visit("/settings");
  await see(phase === "fresh" ? "Delivery is off." : "Workers are enabled.");
  await see("0 connected");
  await visit("/leads");
  const address = "docker-check@example.org";
  if (phase === "fresh") {
    await page.locator("button::-p-text(Add lead)").click();
    await page.locator('dialog input[name="email"]').fill(address);
    await page.click('dialog button[type="submit"]');
  }
  await see(address);
  await visit("/campaigns");
  await see("General Leads");
  assert.equal(await page.$eval("tbody tr td", (cell) => cell.textContent.trim().toLowerCase()), "draft");
  assert.equal(await page.$eval('tbody [data-label="Sent"]', (cell) => cell.textContent), "0");
  assert.deepEqual(errors, []);
  console.log(
    phase === "fresh"
      ? "Signed in and created a draft with delivery off."
      : "Confirmed the draft survived restart and workers are enabled without connected mailboxes.",
  );
} finally {
  await browser.close();
}
