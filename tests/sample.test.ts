import assert from "node:assert/strict";
import { test } from "node:test";
import { simpleParser } from "mailparser";
import { testDatabase } from "./helpers/database";

test("saved previews produce private, two-part .eml samples without a mailbox, tracking, or a send", async (t) => {
  const store = await testDatabase();
  const { prisma } = await import("../src/lib/prisma");
  t.after(async () => {
    await prisma.$disconnect();
    await store.close();
  });
  const { previewLead, downloadSample, savePersonalization } = await import("../src/actions/plan");
  const workspace = await prisma.workspace.create({ data: { name: "Sample" } });
  const campaign = await prisma.campaign.create({
    data: {
      name: "Preview",
      workspaceId: workspace.id,
      steps: {
        create: [
          {
            order: 1,
            body: "Hello",
            variants: {
              create: [
                {
                  name: "B",
                  subject: "An idea for {{firstName}}",
                  body: "<p>Second version</p>",
                  weight: 40,
                },
                {
                  name: "A",
                  subject: "{Hi|Hello} {{firstName}}",
                  body: "<p><strong>{Welcome|Bonjour}</strong>, {{firstName}} &amp; {{city|friends}}!</p>",
                  weight: 60,
                },
              ],
            },
          },
          { order: 2, subject: "", body: "<p>Following up.</p>", waitDays: 2 },
          { order: 3, subject: "New subject", body: "<p>{{missing}}</p>", waitDays: 2 },
          { order: 4, subject: "{{missing}} offer", body: "<p>Hello</p>", waitDays: 1 },
          { order: 5, subject: "", body: "<p>Checking in.</p>", waitDays: 1 },
        ],
      },
      leads: { create: { firstName: "Zoë <Lee>", email: "saved-address@example.org" } },
    },
    include: { leads: true },
  });
  const { id } = campaign.leads[0];
  const view = await previewLead(campaign.id, id);
  assert.ok(view);
  process.env.TRACKING_ENABLED = "true";
  process.env.NEXTAUTH_URL = "https://workspace.example.org";
  const sample = (step: number, version = 0) => downloadSample(campaign.id, id, view.revision, step, version);
  const bytes = await sample(1);
  assert.ok(bytes instanceof Uint8Array);
  const raw = Buffer.from(bytes);
  assert.doesNotMatch(
    raw.toString(),
    /saved-address|workspace\.example|\/api\/track|List-Unsubscribe|X-Unsent/i,
  );
  const first = await simpleParser(raw);
  assert.equal(first.subject, "Hi Zoë <Lee>");
  assert.equal(first.from?.value[0].address, "sender@example.invalid");
  assert.equal(
    first.to && !Array.isArray(first.to) && first.to.value[0].address,
    "recipient@example.invalid",
  );
  assert.match(String(first.html), /<strong>Welcome<\/strong>, Zoë &lt;Lee&gt; &amp; friends!/);
  assert.match(first.text!, /Welcome, Zoë <Lee> & friends!/);
  assert.match(first.text!, /unsubscribe/);
  assert.equal((await simpleParser(Buffer.from((await sample(1, 1))!))).subject, "An idea for Zoë <Lee>");
  assert.equal((await simpleParser(Buffer.from((await sample(2))!))).subject, "Re: Hi Zoë <Lee>");
  for (const [step, version] of [
    [1, 2],
    [1, -1],
    [0, 0],
    [3, 0],
    [4, 0],
    [5, 0],
    [6, 0],
    [1, 0.5],
  ])
    assert.equal(await sample(step, version), null);
  assert.equal(await downloadSample("other", id, view.revision, 1, 0), null);
  await savePersonalization(campaign.id, id, view.revision, { firstName: "Ada" });
  assert.equal(await sample(1), null);
  assert.equal(await prisma.emailLog.count(), 0);
  assert.equal(await prisma.emailAccount.count(), 0);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id } })).nextScheduledAt, null);
  assert.equal((await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status, "DRAFT");
});
