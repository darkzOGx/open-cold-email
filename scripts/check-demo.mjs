// Exercise the isolated demo, never an authenticated or external deployment.
import assert from "node:assert/strict";
import { demoBrowser } from "./demo-browser.mjs";

await demoBrowser(async ({ page, visit, click, text }) => {
  await page.setViewport({ width: 1440, height: 960 });
  await visit("/");
  assert.equal(await text("main h1"), "Overview");
  assert.match(await text("main"), /Today’s capacity/);
  await click('button[aria-label="Recent activity"]');
  assert.match(await text("dialog[open]"), /Recent activity/);
  await page.keyboard.press("Escape");
  assert.equal(await page.$$eval("aside.sidebar nav a", (links) => links.length), 7);
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  await click('[aria-label="Switch theme"]');
  assert.notEqual(await page.evaluate(() => document.documentElement.dataset.theme), theme);
  await visit("/mailboxes");
  assert.equal(await text("main h1"), "Mailboxes");
  assert.match(await text("main"), /Warmup/);
  await click('button[title="Manage alex@orbit.example"]');
  await page.locator('[name="dailyLimit"]').fill("390");
  await click('dialog button[type="submit"]');
  await page.waitForFunction(
    () => !document.querySelector("dialog[open]") && document.body.innerText.includes("390"),
  );
  await visit("/campaigns/community");
  await click('button[title="Start campaign"], button[title="Resume campaign"]');
  await page.waitForSelector('dialog input[name="sender"]');
  while (await page.$('dialog input[name="sender"]:checked:not(:disabled)'))
    await click('dialog input[name="sender"]:checked:not(:disabled)');
  assert.equal(await page.$eval("dialog footer .primary", (b) => b.disabled), true);
  await click('dialog input[name="sender"]');
  await page.waitForFunction(() => !document.querySelector("dialog footer .primary")?.disabled);
  const first = await text("dialog [aria-live]");
  await click('dialog input[name="sender"]:not(:checked)');
  assert.notEqual(await text("dialog [aria-live]"), first);
  await click("dialog footer .primary");
  await page.waitForSelector('button[title="Pause campaign"]');
  await click('button[title="Pause campaign"]');
  await click("dialog footer button:last-child");
  await page.waitForSelector('button[title="Resume campaign"]');
  console.log("Passed theme, mailbox policy, sender selection, simulated launch and pause.");
  await visit("/campaigns/founders/plan?q=guest");
  await click('button[aria-label^="Preview for "]');
  await page.waitForSelector("dialog[open] article");
  assert.equal(await page.$$eval("dialog article", (versions) => versions.length), 2);
  await page.waitForFunction(() =>
    document.querySelector("dialog[open] article")?.innerText.includes("Hi Sam"),
  );
  await click('dialog[open] [aria-label="Preview step 2"]');
  await page.waitForFunction(() =>
    document.querySelector("dialog[open] article")?.innerText.includes("discussion guide"),
  );
  await page.keyboard.press("Escape");
  await visit("/campaigns/founders/plan?state=review");
  assert.match(await text("main"), /guest100@example.org/);
  await visit("/campaigns/community/plan?q=guest3%40example.org");
  await click('button[aria-label^="Preview for "]');
  await click("dialog[open] header.flex button.btn:not(.icon)");
  await page.locator('fieldset input[name="firstName"]').fill("Robin");
  await page.waitForFunction(() =>
    document.querySelector("dialog[open] article")?.innerText.includes("Hi Robin"),
  );
  await click("dialog[open] footer .primary");
  await page.waitForFunction(() => !document.querySelector("dialog[open]"));
  await page.reload({ waitUntil: "networkidle2" });
  await click('button[aria-label^="Preview for "]');
  await page.waitForFunction(() =>
    document.querySelector("dialog[open] article")?.innerText.includes("Hi Robin"),
  );
  await page.keyboard.press("Escape");
  await visit("/mailboxes?view=activity");
  assert.equal(await page.$$eval(".routing-history li", (days) => days.length), 7);
  console.log("Passed recipient preview, suppression filter and activity history.");
  await visit("/unibox");
  await page.waitForSelector("article");
  await click('[aria-label="AI draft"]');
  await click("dialog[open] footer button.primary");
  await page.waitForFunction(
    () => document.querySelector("dialog[open] footer .primary")?.innerText === "Use draft",
  );
  await click("dialog[open] footer .primary");
  await page.waitForFunction(() =>
    document.querySelector('[contenteditable="true"]')?.innerText.includes("Hi "),
  );
  await page.select("select[aria-label='Conversation outcome']", "INTERESTED");
  await page.waitForSelector(".triage-button.labeled");
  await click('button[title="Set reminder"]');
  await click('dialog form button[type="submit"]');
  await page.waitForFunction(
    () =>
      !document.querySelector("dialog[open]") &&
      document.querySelector(".triage .labeled[title='Set reminder']"),
  );
  await click('button[aria-label="Filter conversations"]');
  await page.select("select[name='outcome']", "INTERESTED");
  await click('dialog form button[type="submit"]');
  await page.waitForFunction(
    () =>
      !document.querySelector("dialog[open]") &&
      document.querySelector("aside[aria-label='Conversations'] h1")?.innerText.includes("…") === false,
  );
  await page.type('input[aria-label="Search conversations"]', "no-match-48928");
  await page.waitForFunction(() => document.body.innerText.includes("No matches."));
  console.log("Passed offline AI draft, outcome, reminder and inbox search.");
  await visit("/leads/discovery");
  await page.type('input[name="keywords"]', "photography");
  await click('form button[type="submit"]');
  await page.waitForFunction(() => document.querySelectorAll('input[type="email"]').length === 1);
  assert.match(await text("main"), /studio.saffron/);
  console.log("Passed offline sample search.");
  for (const width of [1366, 768, 390, 320]) {
    await page.setViewport({ width, height: 900 });
    for (const path of [
      "/",
      "/mailboxes",
      "/mailboxes?view=warmup",
      "/mailboxes?view=domains",
      "/mailboxes?view=activity",
      "/campaigns",
      "/campaigns/founders",
      "/campaigns/founders/plan",
      "/campaigns/new",
      "/leads",
      "/leads/discovery",
      "/leads/blocked",
      "/unibox",
      "/analytics",
      "/settings",
      "/settings/replies",
    ]) {
      await visit(path);
    }
    console.log("No horizontal overflow at " + width + "px");
  }
});
