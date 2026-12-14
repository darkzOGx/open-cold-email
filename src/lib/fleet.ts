import type { MailboxBudget } from "./mailboxes";
import { forecast } from "./sending-window";

export function summarizeFleet(boxes: MailboxBudget[]) {
  const enabled = boxes.filter((b) => b.outreachReady).map((b) => b.id);
  const pools = [...new Map(boxes.filter((b) => b.outreachReady).map((b) => [b.pool, b])).values()];
  const sum = (key: "limit" | "used" | "reserved" | "planned") => pools.reduce((n, b) => n + b[key], 0);
  return {
    limit: sum("limit"),
    used: sum("used"),
    reserved: sum("reserved"),
    planned: sum("planned"),
    connected: boxes.length,
    domains: new Set(boxes.map((b) => b.domain)).size,
    senders: enabled.length,
    warming: boxes.filter((b) => b.warmupEnabled).length,
    waiting: boxes.filter((b) => b.warmupEnabled && !b.peers.length).length,
    checks: boxes.reduce((n, b) => n + b.checks, 0),
    errors: boxes.filter((b) => b.syncFailedAt).length,
    available: forecast(boxes, enabled, { newContacts: 0, followups: {} }).capacity,
  };
}
