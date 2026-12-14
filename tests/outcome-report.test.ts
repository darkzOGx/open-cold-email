import assert from "node:assert/strict";
import test from "node:test";
import { testDatabase } from "./helpers/database";
import { reportPeriod } from "../src/lib/period";

test("reply outcomes lead to exactly the corresponding inbox conversations, including older sends", async (t) => {
  const store = await testDatabase();
  const { prisma } = await import("../src/lib/prisma");
  t.after(async () => {
    await prisma.$disconnect();
    await store.close();
  });
  const { getReport } = await import("../src/lib/report");
  const { getInboxPage, setOutcome } = await import("../src/actions/inbox");
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "Studio" } });
  const { id: emailAccountId } = await prisma.emailAccount.create({
    data: {
      workspaceId,
      email: "team@a.test",
      smtpHost: "localhost",
      smtpUser: "team",
      smtpPass: "",
      smtpPort: 587,
      imapHost: "localhost",
      imapPort: 993,
      imapUser: "team",
    },
  });
  const { start, end } = reportPeriod("7");
  const states: Record<string, string | null> = {
    one: "MEETING",
    two: null,
    three: "INTERESTED",
    four: "NOT_INTERESTED",
    five: "FOLLOW_UP",
    six: "MEETING",
  };
  for (const campaignId of ["main", "other"]) {
    await prisma.campaign.create({
      data: {
        workspaceId,
        id: campaignId,
        name: campaignId,
        leads: {
          create: Object.entries(states).map(([lead, outcome]) => ({
            id: campaignId + lead,
            email: lead + "@b.test",
            status: "REPLIED",
            outcome,
          })),
        },
      },
    });
    const event = (id: string, type: string, sentAt: Date) => ({
      leadId: campaignId + id,
      campaignId,
      emailAccountId,
      type,
      sentAt,
    });
    await prisma.emailLog.createMany({
      data: [
        event("one", "SENT", new Date(+start - 1)),
        event("one", "REPLIED", start),
        event("one", "REPLIED", new Date(+start + 1)),
        event("one", "AUTOMATED", new Date(+start + 2)),
        event("two", "REPLIED", new Date(+end - 1)),
        event("three", "REPLIED", new Date(+start - 1)),
        event("four", "REPLIED", end),
        event("five", "AUTOMATED", start),
        event("six", "MANUAL_SENT", start),
        { ...event("six", "REPLIED", start), leadId: null },
      ],
    });
  }
  const report = (campaign?: string, range = "7") => getReport(Promise.resolve({ campaign, range }), true);
  const stats = await report("main");
  assert.equal(stats.current.responders, 0, "no leads both sent and replied during this period");
  assert.deepEqual(stats.outcomes, {
    MEETING: 1,
    UNLABELED: 1,
    INTERESTED: 0,
    FOLLOW_UP: 0,
    NOT_INTERESTED: 0,
  });
  assert.equal((await report()).outcomes?.MEETING, 2);
  assert.equal((await report("other", "0")).outcomes?.INTERESTED, 1);
  for (const [outcome, n] of Object.entries(stats.outcomes!)) {
    const results = await getInboxPage({ campaign: "main", replies: "7", outcome });
    assert.equal(results.total, n);
    assert.ok(
      results.threads.every((row) => row.campaign === "main" && (row.outcome ?? "UNLABELED") === outcome),
    );
  }
  const all = await getInboxPage({ replies: "7" });
  assert.equal(all.total, 4);
  assert.equal((await getInboxPage({ replies: "0" })).total, 6);
  assert.equal(
    (await getInboxPage()).total,
    10,
    "normal inbox also includes automatic notices and other dates",
  );
  await setOutcome("maintwo", "INTERESTED");
  const updated = await report("main");
  assert.equal(updated.outcomes?.INTERESTED, 1);
  assert.equal(updated.outcomes?.UNLABELED, 0);
  assert.equal((await getInboxPage({ campaign: "main", replies: "7", outcome: "UNLABELED" })).total, 0);
});
