export const outcomes = {
  INTERESTED: "Interested",
  MEETING: "Meeting booked",
  FOLLOW_UP: "Follow up",
  NOT_INTERESTED: "Not interested",
} as const;
export function outcomeName(key: string | null) {
  return key && Object.hasOwn(outcomes, key) ? outcomes[key as keyof typeof outcomes] : "";
}
export type InboxFilters = {
  search?: string;
  tab?: "All" | "Unread" | "Resolved" | "Due";
  campaign?: string;
  mailbox?: string;
  outcome?: string;
  scheduled?: boolean;
  lead?: string;
  after?: { time: string; id: string };
};
