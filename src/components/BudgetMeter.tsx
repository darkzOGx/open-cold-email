import type { MailboxBudget } from "@/lib/mailboxes";

export function BudgetMeter({ box: b }: { box: MailboxBudget }) {
  const segments = [
    [Math.max(0, b.used - b.warmUsed), "Other mail", "var(--budget-used)"],
    [b.warmUsed, "Warmup attempts", "var(--budget-warm)"],
    [b.planned, "Upcoming warmup", "var(--budget-plan)"],
    [b.reserved, "Reserved replies", "var(--budget-reply)"],
    [b.available, "Available", "var(--budget-free)"],
  ] as const;
  const label = segments
    .filter((s) => s[0])
    .map(([n, title]) => n + " " + title.toLowerCase())
    .join(", ");
  return (
    <span className="budget-meter" title={label} role="img" aria-label={label || "No capacity"}>
      {segments.map(([n, title, color]) => n > 0 && <i key={title} style={{ flex: n, background: color }} />)}
    </span>
  );
}

export function BudgetLegend() {
  return (
    <span className="budget-legend">
      <span>
        <i style={{ background: "var(--budget-used)" }} />
        Other mail
      </span>
      <span>
        <i style={{ background: "var(--budget-warm)" }} />
        Warmup
      </span>
      <span>
        <i style={{ background: "var(--budget-plan)" }} />
        Planned
      </span>
      <span>
        <i style={{ background: "var(--budget-reply)" }} />
        Reply reserve
      </span>
      <span>
        <i style={{ background: "var(--budget-free)" }} />
        Available
      </span>
    </span>
  );
}
