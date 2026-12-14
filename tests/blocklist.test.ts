import test from "node:test";
import assert from "node:assert/strict";
import { testDatabase } from "./helpers/database";
import { parseLeadCsv } from "../src/components/lead-csv";

test("a blocklist export preserves filtered exclusions across pages and can populate a clean installation", async (t) => {
  const storage = await testDatabase();
  const { prisma } = await import("../src/lib/prisma");
  t.after(async () => {
    await prisma.$disconnect();
    await storage.close();
  });
  const { getBlockedEmails, addBulkToBlocklist, removeFromBlocklist } =
    await import("../src/actions/blocklist");
  const { GET } = await import("../src/app/leads/blocked/export/route");
  const { importLeads } = await import("../src/actions/leads");
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "Sample" } });
  const entries = Array.from({ length: 520 }, (_, i) => ({
    email: "archive" + i + "@example.org",
    firstName: "Alex",
    reason: "Member, opted out",
  }));
  entries[0] = { email: "+newsletter@example.org", firstName: "=test", reason: "Requested by member\nJuly" };
  entries[1] = { email: "member@example.org", firstName: "Sam", reason: "UNSUBSCRIBED" };
  await addBulkToBlocklist(entries, "Fallback");
  await addBulkToBlocklist([{ email: "outside@example.net" }], "Fallback");
  const download = async (query = "") =>
    GET(new Request("http://localhost/leads/blocked/export?q=" + encodeURIComponent(query)));
  const data = await download("@example.org");
  assert.equal(data.headers.get("cache-control"), "private, no-store");
  assert.match(data.headers.get("content-disposition") || "", /blocklist\.csv/);
  const raw = await data.text();
  assert.ok(!raw.includes("outside@example.net"));
  assert.match(raw, /'=test/);
  const parsed = parseLeadCsv(raw, true);
  assert.equal(parsed.invalid + parsed.duplicates, 0);
  assert.equal(parsed.entries.length, 520);
  assert.equal(parsed.entries.find((x) => x.email === "+newsletter@example.org")?.reason, entries[0].reason);
  assert.equal(parsed.entries.find((x) => x.email === "member@example.org")?.reason, "UNSUBSCRIBED");
  assert.equal(parseLeadCsv(raw).entries.find((x) => x.email === "member@example.org")?.reason, undefined);
  const filtered = await getBlockedEmails(1, 20, "member");
  assert.equal(filtered.blockedEmails.length, 20);
  assert.equal(filtered.total, 520);
  assert.equal(parseLeadCsv(await (await download("member")).text(), true).entries.length, filtered.total);
  assert.equal(
    (await (await download("no such reason")).text()).trim(),
    "email,firstName,lastName,reason,blockedAt",
  );
  await prisma.blockedEmail.deleteMany({ where: { workspaceId } });
  const result = await addBulkToBlocklist(parsed.entries);
  assert.equal(result.added, 520);
  assert.equal(
    (await prisma.blockedEmail.findFirstOrThrow({ where: { email: "member@example.org" } })).reason,
    "UNSUBSCRIBED",
  );
  await addBulkToBlocklist([{ email: "MEMBER@example.org" }], "Another label");
  assert.equal(
    (await prisma.blockedEmail.findFirstOrThrow({ where: { email: "member@example.org" } })).reason,
    "UNSUBSCRIBED",
  );
  assert.ok("error" in (await importLeads([{ email: "member@example.org" }], "")));
  const manual = await prisma.blockedEmail.findFirstOrThrow({ where: { email: "archive4@example.org" } });
  await removeFromBlocklist(manual.id);
  assert.equal(await prisma.blockedEmail.count(), 519);
});

test("large suppression lists split by UTF-8 request size and retry without losing or reordering records", async () => {
  const { blocklistBatches } = await import("../src/components/lead-csv");
  const entries = Array.from({ length: 2400 }, (_, i) => ({
    email: "member" + i + "@example.org",
    reason: "Αθήνα, 東京 🇯🇵".repeat(16),
  }));
  const batches = blocklistBatches(entries);
  assert.ok(batches.length > 1);
  assert.deepEqual(batches.flat(), entries);
  for (const batch of batches) assert.ok(Buffer.byteLength(JSON.stringify(batch)) <= 850_000);
  assert.throws(
    () => blocklistBatches([{ email: "large@example.org", reason: "é".repeat(430_000) }]),
    /row/i,
  );
});
