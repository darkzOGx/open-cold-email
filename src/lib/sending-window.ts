import { DateTime } from "luxon";
import { readSchedule, scheduleError } from "../app/campaigns/model";

export function isInSendingWindow(input: unknown, at: DateTime = DateTime.utc()): boolean {
  const schedule = readSchedule(input);
  if (!schedule || scheduleError(schedule)) return false;
  const local = at.setZone(schedule.timezone);
  const time = local.toFormat("HH:mm");
  return schedule.days.includes(local.weekday) && time >= schedule.start && time < schedule.end;
}

// Walk real minutes on scheduled days. A wall-clock time can occur twice, or
// disappear entirely, during a daylight saving transition.
export function nextWindow(input: unknown, now: Date) {
  const schedule = readSchedule(input);
  if (!schedule || scheduleError(schedule)) return null;
  const minute = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
  const from = minute(schedule.start),
    until = minute(schedule.end);
  const local = DateTime.fromJSDate(now, { zone: schedule.timezone });
  const today = local.startOf("day");
  const at = local.startOf("minute").toMillis();
  let start: number | undefined;
  for (let i = 0; i <= 8; i++) {
    const day = today.plus({ days: i });
    if (!schedule.days.includes(day.weekday)) continue;
    const end = day.plus({ days: 1 }).toMillis();
    for (let tick = Math.max(day.toMillis(), at); tick <= end; tick += 60_000) {
      const clock = DateTime.fromMillis(tick, { zone: schedule.timezone });
      const minutes = clock.hour * 60 + clock.minute;
      if (tick < end && minutes >= from && minutes < until) {
        start ??= tick;
      } else if (start !== undefined) {
        return {
          start: new Date(start).toISOString(),
          end: new Date(tick).toISOString(),
          open: at === start,
          timezone: schedule.timezone,
        };
      }
    }
  }
  return null;
}

export function eligibleForStep(
  lead: { campaignId: string; campaign: { status: string }; currentStep: number; status: string },
  campaignId: string,
  stepOrder: number,
) {
  return (
    lead.campaignId === campaignId &&
    lead.campaign.status === "ACTIVE" &&
    ["PENDING", "CONTACTED"].includes(lead.status) &&
    lead.currentStep + 1 === stepOrder
  );
}

// Port of darkzwarmer/schedule_table.py. Weekends advance the day counter.
const rampTable = [
  5, 6, 8, 10, 12, 15, 18, 20, 23, 25, 27, 29, 30, 31, 32, 33, 33, 34, 34, 34, 34, 35, 35, 35, 35, 35, 35, 35,
];

export function ramp(day: number, cap: number) {
  if (day < 1 || !Number.isInteger(day) || cap < 1) return 0;
  return Math.min(cap, rampTable[day - 1] ?? 35);
}

export function midnight(at: Date) {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

export function warmupDay(base: number, since: Date | null, at: Date) {
  return base + (since ? Math.max(0, (midnight(at).getTime() - midnight(since).getTime()) / 86_400_000) : 0);
}

// UTC slots are deterministic across restarts. Only the current slot can run.
export function slotFor(target: number, at: Date) {
  const minutes = (at.getUTCHours() - 7) * 60 + at.getUTCMinutes();
  if (!target || at.getUTCDay() % 6 === 0 || minutes >= 720) return { current: 0, remaining: 0 };
  const current = minutes < 0 ? 0 : 1 + Math.floor((minutes * target) / 720);
  return { current, remaining: target - Math.max(0, current - 1) };
}

type Allowance = { id: string; pool: string; available: number; outreachEnabled: boolean };
type Work = { newContacts: number; followups: Record<string, number> };

export function forecast(mailboxes: Allowance[], selected: string[], work: Work) {
  const pools = new Map<string, { free: number; pending: number }>();
  const enabled = new Set(selected);
  for (const m of mailboxes) {
    if (!m.outreachEnabled || !enabled.has(m.id)) continue;
    const row = pools.get(m.pool) ?? { free: m.available, pending: 0 };
    row.pending += work.followups[m.id] || 0;
    pools.set(m.pool, row);
  }
  let capacity = 0;
  let followups = 0;
  for (const { free, pending } of pools.values()) {
    capacity += free;
    followups += Math.min(free, pending);
  }
  const starts = Math.min(capacity - followups, work.newContacts);
  const waiting =
    work.newContacts + Object.values(work.followups).reduce((n, d) => n + d, 0) - starts - followups;
  return { capacity, followups, starts, waiting };
}
