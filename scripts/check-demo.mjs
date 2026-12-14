// Exercise the isolated demo, never an authenticated or external deployment.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { simpleParser } from "mailparser";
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
  await visit("/campaigns/design");
  await click("main details summary");
  assert.match(await text("main details[open]"), /roundtable-7042@orbit.example/);
  const held = await page.$eval("main details[open] a[download]", async (link) =>
    (await fetch(link.href)).text(),
  );
  assert.match(held, /alex@orbit.example,avery@studio.example/);
  assert.match(held, /<roundtable-7042@orbit.example>/);
  await visit("/campaigns/founders/plan?q=guest");
  await click('button[aria-label^="Preview for "]');
  await page.waitForSelector("dialog[open] article");
  assert.equal(await page.$$eval("dialog article", (versions) => versions.length), 2);
  await page.waitForFunction(() =>
    document.querySelector("dialog[open] article")?.innerText.includes("Hi Sam"),
  );
  const dir = await mkdtemp(join(tmpdir(), "oce-sample-"));
  const context = page.browserContext();
  try {
    await context.setDownloadBehavior({ policy: "allow", downloadPath: dir });
    await click('dialog [aria-label="Download sample .eml for variant B"]');
    const path = join(dir, "sample-step-1-version-2.eml");
    let bytes;
    for (let i = 0; i < 100 && !bytes; i++) {
      bytes = await readFile(path).catch(() => null);
      if (!bytes) await delay(100);
    }
    assert.ok(bytes, "Download sample from preview");
    const mail = await simpleParser(bytes);
    assert.equal(mail.subject, "Roundtable with Horizon");
    assert.match(mail.text, /Hi Sam,/);
    assert.match(String(mail.html), /<p>Hi Sam,/);
    assert.doesNotMatch(bytes.toString(), /guest\d+@example|\/api\/track/);
    console.log("Downloaded and parsed an offline HTML and plain-text sample.");
  } finally {
    await context.setDownloadBehavior({ policy: "default" });
    await rm(dir, { recursive: true, force: true });
  }
  await click('dialog[open] [aria-label="Preview step 2"]');
  await page.waitForFunction(() =>
    document.querySelector("dialog[open] article")?.innerText.includes("discussion guide"),
  );
  assert.equal(await text("dialog[open] article h3"), "Reply to step 1");
  await page.keyboard.press("Escape");
  await visit("/campaigns/founders/plan?q=example.com");
  await click('button[aria-label^="Preview for "]');
  await page.waitForSelector("dialog[open] article h3");
  assert.match(await text("dialog[open] article h3"), /^Re: /);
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
  await click('button[aria-label^="Filter conversations"]');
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
  await visit("/analytics?campaign=founders&range=7");
  const meeting = 'section[aria-label="Reply outcomes"] a[href*="outcome=MEETING"]';
  const expected = await text(meeting + " strong");
  assert.ok(Number(expected.replaceAll(",", "")) > 0);
  await click(meeting);
  await page.waitForFunction(
    (count) => document.querySelector("main h1 span")?.innerText === count,
    {},
    expected,
  );
  assert.equal(new URL(page.url()).searchParams.get("campaign"), "founders");
  assert.equal(new URL(page.url()).searchParams.get("replies"), "7");
  await page.waitForSelector('select[aria-label="Conversation outcome"]');
  const amount = Number(expected.replaceAll(",", ""));
  const selector = 'select[aria-label="Conversation outcome"]';
  assert.equal(await page.$eval(selector, (e) => e.value), "MEETING");
  const original = await page.waitForSelector("[contenteditable=true]");
  await original.click();
  await page.keyboard.type("Follow up Friday");
  await page.select(selector, "INTERESTED");
  await page.waitForFunction(
    () => !document.querySelector('select[aria-label="Conversation outcome"]')?.disabled,
    {},
  );
  await page.waitForFunction(
    (n) => document.querySelector("main h1 span")?.innerText === (n - 1).toLocaleString("en-US"),
    {},
    amount,
  );
  assert.equal(await page.$eval(selector, (e) => e.value), "INTERESTED");
  await page.waitForNetworkIdle();
  assert.ok(
    await page.evaluate((el) => el === document.querySelector("[contenteditable=true]"), original),
    "The active reply editor should never switch recipients",
  );
  assert.match(await text("[contenteditable=true]"), /Follow up Friday/);
  console.log("Active filter reduced after reclassifying. Selected thread stayed open.");
  await click('button[aria-label^="Filter conversations"]');
  assert.equal(await page.$eval('dialog [name="outcome"]', (e) => e.value), "MEETING");
  await page.select('dialog [name="outcome"]', "UNLABELED");
  await click('dialog form button[type="submit"]');
  await page.waitForFunction(() => location.search.includes("UNLABELED"));
  await page.reload({ waitUntil: "networkidle2" });
  assert.match(await text('[aria-label$="Clear inbox filters"]'), /Unlabeled/);
  await click('[aria-label$="Clear inbox filters"]');
  await page.waitForFunction(() => location.search === "");
  console.log("Passed campaign and period drill-down to the exact reply outcome, filter changes and reset.");
  await visit("/leads/blocked");
  await page.evaluate(() =>
    Array.from(document.querySelectorAll("main button"))
      .find((b) => b.innerText.includes("Import"))
      ?.click(),
  );
  await page.waitForSelector('dialog[open] input[type="file"]');
  await page.$eval('dialog[open] input[type="file"]', (input) => {
    const batch = new DataTransfer();
    batch.items.add(
      new File(
        ['email,reason\n+hold@example.org,"Opted out, transferred"\n+hold@example.org,duplicate'],
        "blocks.csv",
        { type: "text/csv" },
      ),
    );
    input.files = batch.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction(() => document.querySelector("dialog[open]")?.innerText.includes("1 valid"));
  await click('dialog[open] form button[type="submit"]');
  await page.waitForFunction(
    () => !document.querySelector("dialog[open]") && document.body.innerText.includes("+hold@example.org"),
  );
  await visit("/leads/blocked?q=transferred");
  const blocks = await page.$eval("main a[download]", async (link) => (await fetch(link.href)).text());
  assert.match(blocks, /mailto:\+hold@example.org,,,"Opted out, transferred"/);
  assert.equal(blocks.trim().split("\n").length, 2);
  console.log("Passed CSV blocklist import, duplicate exclusion and filtered export.");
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
      "/unibox?campaign=founders&outcome=MEETING&replies=7",
      "/analytics",
      "/settings",
      "/settings/replies",
    ]) {
      await visit(path);
    }
    console.log("No horizontal overflow at " + width + "px");
  }
});
