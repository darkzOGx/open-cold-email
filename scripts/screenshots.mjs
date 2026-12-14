// Run against a fresh npm run demo. Never capture a signed-in workspace.
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { demoBrowser } from "./demo-browser.mjs";

const output = new URL("../docs/images/", import.meta.url);
await mkdir(output, { recursive: true });
await demoBrowser(async ({ page, visit, click, check }) => {
  async function capture(name, fit = false) {
    await page.waitForNetworkIdle({ idleTime: 500 });
    if (fit) {
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      if (height > page.viewport().height) await page.setViewport({ ...page.viewport(), height });
    }
    await page.evaluate(() => document.fonts.ready);
    await check();
    await page.screenshot({ path: fileURLToPath(new URL(name + ".png", output)) });
    console.log("Captured " + name);
  }
  await visit("/", 1440, 1040, "light");
  await page.waitForSelector(".recharts-area-curve");
  await capture("overview", true);
  await visit("/mailboxes", 1440, 920, "light");
  await capture("mailboxes", true);
  await visit("/mailboxes?view=warmup", 1440, 920, "dark");
  await capture("warmup", true);
  await visit("/mailboxes?view=activity", 1390, 864, "light");
  await capture("routing");
  await visit("/campaigns/founders/edit", 1390, 940, "light");
  await click('nav[aria-label="Campaign setup"] button:nth-child(2)');
  await page.waitForSelector('[contenteditable="true"]');
  await capture("sequence", true);
  await visit("/campaigns/community", 1280, 1000, "light");
  await click('button[title="Start campaign"]');
  await click('dialog input[name="sender"][value="alex"]');
  await click('dialog input[name="sender"][value="mia"]');
  await page.waitForFunction(() => !document.querySelector("dialog footer .primary")?.disabled);
  await capture("launch");
  await visit("/campaigns/founders/plan", 1420, 915, "light");
  await capture("delivery-plan");
  await visit("/campaigns/founders/plan?q=guest104", 1280, 900, "light");
  await click('button[aria-label^="Preview for "]');
  await page.waitForSelector("dialog article");
  await capture("preview");
  await visit("/unibox", 1440, 905, "dark");
  await page.waitForSelector('[aria-label="Conversation"] time');
  await page.waitForSelector('[contenteditable="true"]');
  await click('button[aria-label="AI draft"]');
  await click("dialog[open] footer .primary");
  await page.waitForFunction(
    () => document.querySelector("dialog[open] footer .primary")?.innerText === "Use draft",
  );
  await click("dialog[open] footer .primary");
  await page.waitForFunction(() =>
    document.querySelector('[contenteditable="true"]')?.innerText.includes("Hi "),
  );
  await capture("unibox");
  await visit("/leads", 1400, 874, "light");
  await capture("leads");
  await visit("/leads/discovery", 1366, 916, "light");
  await capture("discovery", true);
  await visit("/analytics", 1440, 934, "dark");
  await capture("analytics", true);
  await visit("/", 390, 844, "light");
  await capture("mobile-overview");
  await visit("/mailboxes?view=warmup", 390, 844, "dark");
  await capture("mobile-warmup");
  await visit("/unibox", 390, 844, "light");
  await capture("mobile-inbox");
});
