import { replyText as messageText } from "../../components/reply-text";
import { replaceVariables, replaceSpintax, leadVariables } from "../../lib/spintax";

export { messageText };
export const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export type Schedule = { days: number[]; start: string; end: string; timezone: string };
export type Message = { subject: string | null; body: string };
export type Variant = Message & { id?: string; name: string; weight: number };
export type SequenceStep = Message & { waitDays: number; variants: Variant[] };
export type Recipient = {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
  variables?: unknown;
};

export const defaultSchedule: Schedule = {
  days: [1, 2, 3, 4, 5],
  start: "09:00",
  end: "17:00",
  timezone: "UTC",
};

// Older forms wrote short day names and omitted the time zone. The worker
// requires ISO weekday numbers and a zone, so never present a fallback as live.
export function readSchedule(value: unknown): Schedule | null {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const { days, start, end, timezone } = value as Record<string, unknown>;
  if (!Array.isArray(days) || typeof start !== "string" || typeof end !== "string") return null;
  const normalized = days
    .map((day) => (typeof day === "string" ? weekdays.indexOf(day) + 1 : day))
    .filter((day) => Number.isInteger(day) && day > 0 && day <= 7);
  return {
    days: [...new Set<number>(normalized)].sort(),
    start,
    end,
    timezone: typeof timezone === "string" ? timezone : "",
  };
}

export function scheduleError(schedule: Schedule) {
  if (!schedule.days.length) return "Select at least one sending day.";
  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!validTime.test(schedule.start) || !validTime.test(schedule.end) || schedule.start >= schedule.end) {
    return "Choose a start time earlier than the end time on the same day.";
  }
  try {
    Intl.DateTimeFormat("en", { timeZone: schedule.timezone });
  } catch {
    return "Choose a valid time zone.";
  }
  return "";
}

export function scheduleLabel(schedule: Schedule) {
  const days = schedule.days.map((day) => weekdays[day - 1]);
  if (days.length === 7) return "Every day";
  if (days.length > 2 && schedule.days.at(-1)! - schedule.days[0] === days.length - 1) {
    return days[0] + " – " + days.at(-1);
  }
  return days.join(", ");
}

export function balanceVariants(variants: Variant[]) {
  const weight = Math.floor(100 / variants.length);
  return variants.map((variant, index) => ({
    ...variant,
    name: String.fromCharCode(65 + index),
    weight: weight + (index < 100 % variants.length ? 1 : 0),
  }));
}

export function sequenceError(steps: SequenceStep[], allowUnfinished = false, firstOrder = 1) {
  if (!steps.length) return "Add a message to the sequence.";
  for (const [index, step] of steps.entries()) {
    const order = firstOrder + index;
    const label = "Step " + order;
    if (!Number.isInteger(step.waitDays) || step.waitDays < 0 || step.waitDays > 36500)
      return label + " needs a whole number of days from 0 to 36,500.";
    const { variants } = step;
    if (
      variants.length &&
      (variants.length < 2 ||
        variants.some((v) => !Number.isInteger(v.weight) || v.weight < 1) ||
        variants.reduce((sum, v) => sum + v.weight, 0) !== 100)
    ) {
      return label + " needs at least two positive, whole percentages totaling 100%.";
    }
    if (
      !allowUnfinished &&
      (variants.length ? variants : [step]).some(
        (v) => (order === 1 && !v.subject?.trim()) || !messageText(v.body),
      )
    )
      return (
        label +
        (order === 1
          ? " needs a subject and message for every version."
          : " needs a message for every version.")
      );
  }
  return "";
}

/** Pick the first spintax option so changing recipients keeps the copy stable. */
export function previewText(text: string, recipient: Recipient) {
  return replaceVariables(replaceSpintax(text, true), leadVariables(recipient));
}
