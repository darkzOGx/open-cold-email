import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

// Only ever exercise a disposable demo on this machine. Third-party network
// requests, console exceptions and page overflow fail the test.
export async function demoBrowser(run) {
  const port = process.env.PORT || "3000";
  assert.match(port, /^\d+$/);
  const base = "http://127.0.0.1:" + port;
  const browser = await puppeteer.launch(
    process.env.PUPPETEER_EXECUTABLE_PATH
      ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH }
      : { channel: "chrome" },
  );
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text().slice(0, 200));
    });
    page.on("response", (res) => {
      if (res.status() >= 400) errors.push(res.status() + " " + new URL(res.url()).pathname);
    });
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      if (req.url().startsWith(base + "/") || /^(data|blob):/.test(req.url())) void req.continue();
      else {
        errors.push("Unexpected request to " + new URL(req.url()).hostname);
        void req.abort();
      }
    });
    const check = async () => {
      assert.ok(await page.$(".demo-indicator"), "Use a fresh npm run demo.");
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
        "Overflow on " + page.url(),
      );
      assert.deepEqual(errors, []);
    };
    const visit = async (path, width, height, theme) => {
      if (width) await page.setViewport({ width, height, deviceScaleFactor: width > 800 ? 1.5 : 2 });
      if (theme) await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
      await page.goto(base + path, { waitUntil: "networkidle2", timeout: 60_000 });
      await page.waitForSelector(".demo-indicator");
      await page.waitForSelector("main h1");
      await page.evaluate(() => document.fonts.ready);
      await check();
    };
    const click = async (selector) => {
      await page.waitForSelector(selector, { visible: true });
      await page.click(selector);
    };
    const text = (selector) => page.$eval(selector, (el) => el.innerText);
    try {
      await run({ page, visit, click, text, check });
      await check();
    } catch (error) {
      console.error(page.url(), errors);
      throw error;
    }
  } finally {
    await browser.close();
  }
}
