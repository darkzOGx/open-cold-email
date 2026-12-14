import { Prisma } from "@prisma/client";
import { readSchedule, scheduleError, sequenceError, type SequenceStep } from "../app/campaigns/model";
import { needsThread, previousThreads } from "./campaign-thread";
import { midnight, nextWindow } from "./sending-window";
import { leadVariables, requiredFields, fieldValue } from "./spintax";

type DB = Prisma.TransactionClient;
type Campaign = { id: string; workspaceId: string; steps: SequenceStep[]; schedule: unknown };

type Row = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  variables: Prisma.JsonValue;
  currentStep: number;
  nextScheduledAt: Date | null;
  assignedAccountId: string | null;
  held: boolean;
  suppressed: boolean;
  conflict: string | null;
};

export function stepFields(step: Pick<SequenceStep, "subject" | "body" | "variants">) {
  const copies = step.variants.length ? step.variants : [step];
  return [...new Set(copies.flatMap((c) => requiredFields((c.subject ?? "") + "\n" + c.body)))];
}

// Only the next 1,000 leads and their reasons cross the DB boundary at a time.
// Suppression takes priority over overlaps, and a completed step never needs
// personalization again. The same scan backs the preview, launch and CSV.
export async function* reviewRows(db: DB, campaign: Campaign, onlyIds?: string[]) {
  const { id, workspaceId, steps } = campaign;
  const requirements = steps.map(stepFields);
  const threaded = steps.map((step, index) => index > 0 && needsThread(step));
  let after = "";
  for (;;) {
    const rows: Row[] = await db.$queryRaw`
      WITH batch AS (
        SELECT id,email,"firstName","lastName","companyName",variables,"currentStep","nextScheduledAt","assignedAccountId"
          FROM "Lead" WHERE "campaignId"=${id} AND id > ${after}
          ${onlyIds ? Prisma.sql`AND id IN (${Prisma.join(onlyIds)})` : Prisma.empty}
          AND status IN ('PENDING','CONTACTED') AND "currentStep" < ${steps.length}
          ORDER BY id LIMIT 1000
      )
      SELECT b.*,
        EXISTS (SELECT 1 FROM "EmailLog" e WHERE e."leadId"=b.id AND e."campaignId"=${id}
          AND e.type IN ('PENDING','FAILED')) AS held,
        (EXISTS (SELECT 1 FROM "BlockedEmail" x WHERE x."workspaceId"=${workspaceId} AND lower(x.email)=lower(b.email))
         OR EXISTS (SELECT 1 FROM "Lead" l JOIN "Campaign" c ON c.id=l."campaignId"
           WHERE c."workspaceId"=${workspaceId} AND lower(l.email)=lower(b.email)
           AND l.status IN ('BOUNCED','UNSUBSCRIBED'))) AS suppressed,
        (SELECT c.name FROM "Lead" l JOIN "Campaign" c ON c.id=l."campaignId"
          WHERE c.id<>${id} AND c."workspaceId"=${workspaceId} AND c.status='ACTIVE'
          AND lower(l.email)=lower(b.email) AND l.status IN ('PENDING','CONTACTED')
          AND EXISTS (SELECT 1 FROM "CampaignStep" s WHERE s."campaignId"=c.id AND s."order">l."currentStep")
          ORDER BY c.id LIMIT 1) AS conflict
        FROM batch b ORDER BY b.id`;
    const replies = rows.filter((row) => threaded[row.currentStep]);
    const parents = await previousThreads(db, id, replies);
    for (const row of rows) {
      after = row.id;
      let reason = "",
        issue: "suppressed" | "held" | "overlap" | "missing" | "thread" | null = null;
      if (row.suppressed) {
        issue = "suppressed";
        reason = "Blocked, bounced or unsubscribed";
      } else if (row.held) {
        issue = "held";
        reason = "Previous delivery unconfirmed";
      } else if (row.conflict !== null) {
        issue = "overlap";
        reason = "Active in " + row.conflict;
      } else if (threaded[row.currentStep] && !parents.has(row.id)) {
        issue = "thread";
        reason =
          "No confirmed message for step " +
          row.currentStep +
          ". Add a subject to step " +
          (row.currentStep + 1) +
          ".";
      } else {
        const values = leadVariables(row);
        for (let i = row.currentStep; i < steps.length; i++) {
          const missing = requirements[i].filter((f) => !fieldValue(values, f));
          if (!missing.length) continue;
          issue = "missing";
          reason = "Step " + (i + 1) + " needs " + missing.join(", ");
          break;
        }
      }
      yield {
        id: row.id,
        step: row.currentStep + 1,
        issue,
        reason,
        email: row.email,
        sender: row.assignedAccountId,
        due: row.nextScheduledAt,
      };
    }
    if (rows.length < 1000) break;
  }
}

export async function reviewCampaign(db: DB, campaign: Campaign, now = new Date()) {
  const required = new Set<string>();
  const followups: Record<string, number> = {};
  const totals = { suppressed: 0, held: 0, overlap: 0, missing: 0, thread: 0 };
  const examples: { email: string; reason: string }[] = [];
  const schedule = readSchedule(campaign.schedule);
  const invalid = !schedule ? "Choose a schedule." : scheduleError(schedule) || sequenceError(campaign.steps);
  const window = nextWindow(schedule, now);
  const end = midnight(now).getTime() + 86_400_000;
  const cutoff = window && Date.parse(window.start) < end ? Math.min(Date.parse(window.end), end) : 0;
  let newContacts = 0,
    later = 0,
    eligible = 0;
  for await (const row of reviewRows(db, campaign)) {
    if (row.issue) {
      totals[row.issue]++;
      if (
        examples.length < 3 &&
        (row.issue === "missing" || row.issue === "overlap" || row.issue === "thread")
      )
        examples.push({ email: row.email, reason: row.reason });
      continue;
    }
    eligible++;
    if (row.sender) required.add(row.sender);
    if ((row.due ?? now).getTime() >= cutoff) later++;
    else if (row.sender) followups[row.sender] = (followups[row.sender] ?? 0) + 1;
    else newContacts++;
  }
  return {
    ...totals,
    examples,
    window,
    invalid,
    eligible,
    required: [...required],
    newContacts,
    followups,
    later,
  };
}
