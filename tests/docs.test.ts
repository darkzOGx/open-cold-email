import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";

const read = (file: string) => readFileSync(file, "utf8");
const guides = [
  "README.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  ...readdirSync("docs")
    .filter((name) => name.endsWith(".md"))
    .map((name) => "docs/" + name),
];

test("the guides link to local files, headings and runnable npm scripts", () => {
  const scripts = JSON.parse(read("package.json")).scripts;
  for (const file of guides) {
    const guide = read(file);
    for (const [, name] of guide.matchAll(/npm(?:\.cmd)? run ([\w:-]+)/g)) {
      assert.ok(scripts[name], file + " references an unknown npm script " + name);
    }
    for (const [, link] of guide.matchAll(/(?:\]\(|<img [^>]*src=")([^\s)"]+)/g)) {
      if (!link || /^https?:/.test(link)) continue;
      const [path, anchor] = link.split("#");
      const target = path ? resolve(dirname(file), path) : file;
      assert.ok(existsSync(target), file + " links to missing " + link);
      if (anchor) {
        const headings = Array.from(read(target).matchAll(/^#+ (.+)$/gm), (m) =>
          m[1]
            .toLowerCase()
            .replace(/[^\w -]/g, "")
            .replaceAll(" ", "-"),
        );
        assert.ok(headings.includes(anchor), file + " links to missing heading " + link);
      }
    }
  }
});

test("every README screenshot exists at reading resolution and the gallery has no stale images", () => {
  const paths = Array.from(read("README.md").matchAll(/docs\/images\/([\w-]+\.png)/g), (m) => m[1]);
  assert.ok(paths.length > 0);
  assert.deepEqual(
    paths.sort(),
    readdirSync("docs/images")
      .filter((f) => f.endsWith(".png"))
      .sort(),
  );
  for (const name of paths) {
    const bytes = readFileSync("docs/images/" + name);
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.ok(bytes.readUInt32BE(16) >= (name.startsWith("mobile-") ? 640 : 1200), name);
  }
});
