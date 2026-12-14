import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { demoBrowser } from "./demo-browser.mjs";
const require = createRequire(import.meta.url);

await demoBrowser(async ({ page, visit, click }) => {
  const failures = new Set();
  for (const theme of ["light", "dark"]) {
    for (const route of [
      "/",
      "/mailboxes",
      "/mailboxes?view=warmup",
      "/mailboxes?view=activity",
      "/campaigns",
      "/campaigns/founders",
      "/campaigns/founders/plan",
      "/campaigns/founders/plan?q=guest104",
      "/campaigns/community",
      "/campaigns/design",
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
      await visit(route, 1366, 920, theme);
      if (route.endsWith("?q=guest104")) {
        await click('button[aria-label^="Preview for "]');
        await page.waitForSelector('dialog button[aria-label^="Download sample"]');
      }
      if (route === "/campaigns/design") {
        await click("main details summary");
        await page.waitForSelector("main details[open] a[download]");
      }
      if (route === "/campaigns/community") {
        await click('button[title="Start campaign"]');
        await page.waitForSelector('dialog input[name="sender"]');
      }
      await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => {
        const result = await window.axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
          resultTypes: ["violations"],
        });
        return result.violations.map((v) => ({
          id: v.id,
          nodes: v.nodes.map((n) => ({ node: n.target.join(" "), detail: n.failureSummary })),
        }));
      });
      for (const v of violations) {
        for (const { node, detail } of v.nodes) {
          const key = [theme, v.id, detail, v.id === "label-content-name-mismatch" ? node : ""].join(" ");
          if (!failures.has(key)) console.log(theme, route, v.id, node, detail);
          failures.add(key);
        }
      }
    }
    console.log("Checked " + theme + " theme");
  }
  assert.equal(failures.size, 0, "Automated accessibility checks failed.");
});
