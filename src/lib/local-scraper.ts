import puppeteer, { type Browser } from "puppeteer-core";
import {
  profilesFromResults,
  searchError,
  type ScraperResult,
  type ProfileSearchResponse,
} from "./firecrawl";

export async function runLocalScraper(
  query: string,
  platform: ScraperResult["platform"],
): Promise<ProfileSearchResponse> {
  let browser: Browser | undefined;
  try {
    browser = await puppeteer.launch({
      headless: true,
      ...(process.env.PUPPETEER_EXECUTABLE_PATH
        ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH }
        : { channel: "chrome" as const }),
      timeout: 20_000,
      protocolTimeout: 30_000,
    });

    const page = await browser.newPage();
    const response = await page.goto(
      "https://www.google.com/search?q=" + encodeURIComponent(query) + "&hl=en&num=20",
      {
        waitUntil: "domcontentloaded",
        timeout: 25_000,
      },
    );
    if (response?.status() === 429)
      return searchError("Search rate limit reached. Wait before trying again.");
    const finalUrl = new URL(page.url());
    if (!response?.ok() || finalUrl.origin !== "https://www.google.com" || finalUrl.pathname !== "/search") {
      return searchError("The search provider denied access or requires confirmation. Search stopped.");
    }

    const rawResults = await page.evaluate(() => {
      const items: { url: string; title: string; description: string }[] = [];
      for (const div of document.querySelectorAll<HTMLElement>("div.g")) {
        const link = div.querySelector("a");
        if (link?.href) {
          items.push({
            url: link.href,
            title: div.querySelector("h3")?.innerText.slice(0, 512) || "",
            description: div.innerText.slice(0, 2048),
          });
        }
        if (items.length === 20) break;
      }
      return items;
    });
    if (!rawResults.length) {
      return searchError(
        "No readable results from the local browser. The search provider may require confirmation.",
      );
    }

    return profilesFromResults(rawResults, platform);
  } catch {
    return searchError("Local search failed. Check the server’s browser installation and network access.");
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch {
        browser.process()?.kill();
      }
    }
  }
}
