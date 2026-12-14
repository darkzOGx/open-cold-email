import test from "node:test";
import assert from "node:assert/strict";
import { testDatabase } from "./helpers/database";
import { localMailbox } from "./helpers/mailbox";
import { previewText } from "../src/app/campaigns/model";
import * as fields from "../src/lib/spintax";
import * as window from "../src/lib/sending-window";

test("personalization fallbacks coexist with spintax and never interpret contact data as template code", () => {
  const name = "{{lastName}}";
  assert.equal(
    previewText("{Hi|Hello} {{firstName|there}} at {{companyName|your team}}", {
      firstName: name,
      lastName: "Ng",
      email: "pat@example.org",
    }),
    "Hi " + name + " at your team",
  );
  assert.equal(previewText("{{firstName|there}}", { email: "user@example.org", firstName: " " }), "there");
  assert.deepEqual(fields.requiredFields("{Hi|Hey} {{firstName|there}} {lastName} {{role}} {{role}}"), [
    "lastName",
    "role",
  ]);
  assert.deepEqual(fields.requiredFields("{{oops| }} {{firstName}} {{lastName}}"), [
    "oops",
    "firstName",
    "lastName",
  ]);
  assert.equal(fields.replaceVariables("{{toString}}", {}), "");
});

test("launch estimates follow the actual clock even through DST and UTC rollover", () => {
  const ny = { days: [7], start: "02:00", end: "04:00", timezone: "America/New_York" };
  const w = window.nextWindow(ny, new Date("2026-03-08T04:30Z"));
  assert.equal(w?.start, "2026-03-08T07:00:00.000Z");
  assert.equal(w?.end, "2026-03-08T08:00:00.000Z");
  assert.equal(
    window.nextWindow({ ...ny, end: "02:15" }, new Date("2026-03-08T04:30Z"))?.start,
    "2026-03-15T06:00:00.000Z",
  );
  assert.equal(window.nextWindow({ ...ny, days: [] }, new Date()), null);
  const local = { days: [7], start: "17:00", end: "22:00", timezone: "America/Chicago" };
  assert.equal(window.nextWindow(local, new Date("2026-12-14T00:01:05Z"))?.open, true);
});

test("launch review checks every remaining variant, avoids parallel outreach, and copies drafts without contacts", async (t) => {
  const storage = await testDatabase();
  const mail = await localMailbox();
  const { prisma } = await import("../src/lib/prisma");
  const { toggleCampaignStatus, duplicateCampaign } = await import("../src/actions");
  const { getLaunchPlan } = await import("../src/actions/mailboxes");
  const { deliverStep } = await import("../src/worker/campaign-queue");
  t.after(async () => {
    await prisma.$disconnect();
    await mail.close();
    await storage.close();
  });
  process.env.WORKERS_ENABLED = "true";
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "Studio" } });
  const box = await prisma.emailAccount.create({
    data: { ...mail.account, workspaceId, outreachEnabled: true },
  });
  const schedule = {
    days: [1, 2, 3, 4, 5, 6, 7],
    start: "00:00",
    end: "23:59",
    timezone: new Date().getUTCHours() === 23 ? "Asia/Tokyo" : "UTC",
  };
  const draft = await prisma.campaign.create({
    data: {
      workspaceId,
      name: "Conference",
      schedule,
      steps: {
        create: [
          { order: 1, subject: "Hi {{firstName|there}}", body: "Hello" },
          {
            order: 2,
            subject: "Follow up",
            body: "Hi",
            waitDays: 2,
            variants: {
              create: [
                { name: "A", subject: "Hi", body: "Welcome" },
                { name: "B", subject: "Hi", body: "Welcome to {{city}}" },
              ],
            },
          },
        ],
      },
      leads: {
        create: [
          { email: "alex@example.com", variables: { city: "Oslo" } },
          { email: "em@example.com" },
          { email: "other@example.com" },
          { email: "done@example.com", currentStep: 2, status: "CONTACTED" },
          { email: "stop@example.com", assignedAccountId: box.id },
        ],
      },
    },
  });
  const another = await prisma.campaign.create({
    data: {
      workspaceId,
      name: "Meeting",
      schedule,
      status: "ACTIVE",
      steps: { create: { order: 1, body: "Welcome" } },
      leads: { create: { email: "OTHER@example.com" } },
    },
  });
  await prisma.blockedEmail.create({ data: { workspaceId, email: "stop@example.com" } });
  const plan = await getLaunchPlan(draft.id);
  assert.equal(plan.missing, 1);
  assert.equal(plan.overlap, 1);
  assert.equal(plan.suppressed, 1);
  assert.equal(plan.newContacts, 1);
  assert.deepEqual(plan.required, []);
  assert.match(JSON.stringify(plan.examples), /city/);
  assert.match(JSON.stringify(plan.examples), /Meeting/);
  await assert.rejects(toggleCampaignStatus(draft.id, "DRAFT", [box.id]), /other campaign|review/);
  assert.equal(await prisma.campaignMailbox.count(), 0);
  const { GET } = await import("../src/app/campaigns/[id]/review/route");
  const csv = await GET(new Request("http://localhost/"), { params: Promise.resolve({ id: draft.id }) });
  const content = await csv.text();
  assert.match(content, /em@example.com.*city/);
  assert.match(content, /other@example.com.*Meeting/);
  assert.doesNotMatch(content, /alex@example.com/);
  const { deliveryPlan, previewLead, savePersonalization } = await import("../src/actions/plan");
  const before = await deliveryPlan(draft.id, {});
  assert.deepEqual(before.counts, { eligible: 0, waiting: 1, review: 3 });
  assert.equal(before.rows.find((r) => r.email === "em@example.com")?.reason, "Step 2 needs city");
  const sample = before.rows.find((r) => r.email === "alex@example.com")!;
  const preview = await previewLead(draft.id, sample.id);
  assert.ok(preview);
  assert.equal(preview.steps.length, 2);
  const { fillCopy } = await import("../src/lib/spintax");
  assert.equal(fillCopy(preview.steps[0].versions[0], preview.fields).subject, "Hi there");
  assert.equal(
    fillCopy(preview.steps[1].versions[1], { ...preview.fields, city: "{{firstName}}" }).body,
    "Welcome to {{firstName}}",
  );
  assert.deepEqual(preview.steps[1].required, ["city"]);
  assert.equal(preview.fields.city, "Oslo");
  assert.ok(preview.editable);
  await assert.rejects(
    savePersonalization(draft.id, sample.id, preview.revision, { email: "elsewhere@example.org" }),
    /field/,
  );
  await assert.rejects(
    savePersonalization(draft.id, sample.id, preview.revision, { unknown: "value" }),
    /field/,
  );
  await savePersonalization(draft.id, sample.id, preview.revision, { firstName: "Al", city: "London" });
  await assert.rejects(
    savePersonalization(draft.id, sample.id, preview.revision, { city: "Paris" }),
    /changed/,
  );
  const saved = await previewLead(draft.id, sample.id);
  assert.equal(saved?.fields.city, "London");
  assert.equal(saved?.fields.firstName, "Al");
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: sample.id } })).nextScheduledAt, null);
  assert.equal(await previewLead(another.id, sample.id), null);
  assert.equal(await prisma.emailLog.count(), 0);
  assert.equal(mail.delivered.length, 0);
  const full = await GET(new Request("http://localhost/?all=1"), {
    params: Promise.resolve({ id: draft.id }),
  });
  const all = await full.text();
  assert.match(all, /alex@example.com,1,.*Draft/);
  assert.equal(all.trim().split("\n").length, 5);
  await prisma.campaign.update({ where: { id: another.id }, data: { status: "PAUSED" } });
  await assert.rejects(toggleCampaignStatus(draft.id, "DRAFT", [box.id]), /field|review/);
  await prisma.campaignStepVariant.updateMany({
    where: { name: "B" },
    data: { body: "Welcome to {{city|our event}}" },
  });
  await toggleCampaignStatus(draft.id, "DRAFT", [box.id]);
  const after = await deliveryPlan(draft.id, { q: "alex" });
  assert.equal(after.rows.length, 1);
  assert.equal(after.rows[0].state, "eligible");
  const active = await previewLead(draft.id, sample.id);
  assert.equal(active?.editable, false);
  await assert.rejects(
    savePersonalization(draft.id, sample.id, active!.revision, { city: "Oslo" }),
    /pause/i,
  );
  await prisma.workspace.update({ where: { id: workspaceId }, data: { deliveryPaused: true } });
  const paused = await deliveryPlan(draft.id, { state: "waiting" });
  assert.equal(paused.rows.length, 3);
  assert.match(paused.rows[0].reason, /workspace.*paused/i);
  await prisma.workspace.update({ where: { id: workspaceId }, data: { deliveryPaused: false } });
  const { addLeadsToCampaign } = await import("../src/actions/leads");
  const holding = await prisma.campaign.create({ data: { name: "Staging", workspaceId } });
  const third = await prisma.campaign.create({
    data: {
      name: "In progress",
      workspaceId,
      status: "ACTIVE",
      schedule,
      steps: { create: { order: 1, body: "Hello" } },
      leads: { create: { email: "dupe@example.org" } },
    },
  });
  const transfer = await prisma.lead.create({ data: { campaignId: holding.id, email: "dupe@example.org" } });
  const result = await addLeadsToCampaign(draft.id, [transfer.id]);
  assert.equal(result.success, false);
  assert.match(result.error ?? "", /another campaign/);
  assert.equal((await prisma.lead.findUniqueOrThrow({ where: { id: transfer.id } })).campaignId, holding.id);
  await prisma.campaign.update({ where: { id: third.id }, data: { status: "PAUSED" } });
  assert.equal((await addLeadsToCampaign(draft.id, [transfer.id])).success, true);
  const duplicate = await duplicateCampaign(draft.id);
  const copy = await prisma.campaign.findUniqueOrThrow({
    where: { id: duplicate.id },
    include: {
      leads: true,
      steps: { include: { variants: true }, orderBy: { order: "asc" } },
      logs: true,
      senders: true,
    },
  });
  assert.equal(copy.status, "DRAFT");
  assert.equal(copy.leads.length + copy.logs.length + copy.senders.length, 0);
  assert.equal(copy.steps[1].variants.length, 2);
  assert.deepEqual(copy.schedule, schedule);
  assert.equal(copy.steps[1].waitDays, 2);
  const { parseLeadCsv } = await import("../src/components/lead-csv");
  const { importLeads } = await import("../src/actions/leads");
  const entries = parseLeadCsv(
    "email,firstName,var:city,var:jobTitle,ignored\nnew@example.com,Ari,Boston,Lead,private",
  ).entries;
  await importLeads(entries, copy.id);
  const { GET: exportLeads } = await import("../src/app/leads/export/route");
  const exported = await (
    await exportLeads(new Request("http://localhost/leads/export?campaign=" + copy.id))
  ).text();
  assert.match(exported, /var:city/);
  assert.doesNotMatch(exported, /private/);
  assert.deepEqual(parseLeadCsv(exported).entries[0].variables, entries[0].variables);
  // An edit after review cannot turn an unresolved field into a live message.
  await prisma.campaignStep.updateMany({
    where: { campaignId: draft.id, order: 1 },
    data: { subject: "Hi {{oops}}" },
  });
  const lead = await prisma.lead.findFirstOrThrow({ where: { email: "alex@example.com" } });
  await deliverStep({ leadId: lead.id, campaignId: draft.id, stepOrder: 1 });
  assert.equal(mail.delivered.length, 0);
  assert.equal((await prisma.campaign.findUniqueOrThrow({ where: { id: draft.id } })).status, "PAUSED");
  assert.equal((await prisma.emailAccount.findUniqueOrThrow({ where: { id: box.id } })).sentToday, 0);
});
