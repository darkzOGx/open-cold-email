import { ranges } from "./period";

export const outcomes = {
  INTERESTED: "Interested",
  MEETING: "Meeting booked",
  FOLLOW_UP: "Follow up",
  NOT_INTERESTED: "Not interested",
} as const;
export const outcomeLabels = { ...outcomes, UNLABELED: "Unlabeled" } as const;
export type OutcomeCounts = Record<keyof typeof outcomeLabels, number>;

export function outcomeName(key: string | null) {
  return key && Object.hasOwn(outcomes, key) ? outcomes[key as keyof typeof outcomes] : "";
}
export type InboxFilters = {
  search?: string;
  tab?: "All" | "Unread" | "Resolved" | "Due";
  campaign?: string;
  mailbox?: string;
  outcome?: string;
  replies?: string;
  scheduled?: boolean;
  lead?: string;
  after?: { time: string; id: string };
};

export function readInboxFilters(params: Record<string, string | string[] | undefined>) {
  const result: InboxFilters = {};
  for (const key of ["campaign", "mailbox"] as const) {
    const value = params[key];
    if (typeof value === "string" && value) result[key] = value;
  }
  const { outcome, replies } = params;
  if (typeof outcome === "string" && Object.hasOwn(outcomeLabels, outcome)) result.outcome = outcome;
  if (typeof replies === "string" && ranges.some((n) => String(n) === replies)) result.replies = replies;
  if (params.scheduled === "1") result.scheduled = true;
  return result;
}
