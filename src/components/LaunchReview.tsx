"use client";
import Link from "next/link";
import { CalendarClock, LockKeyhole } from "lucide-react";
import { forecast } from "@/lib/sending-window";
import type { getLaunchPlan } from "@/actions/mailboxes";
import { BudgetMeter, BudgetLegend } from "./BudgetMeter";

export type LaunchPlan = Awaited<ReturnType<typeof getLaunchPlan>>;
export function LaunchReview({
  plan,
  selected,
  onChange,
}: {
  plan: LaunchPlan;
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const { capacity, starts, followups, waiting } = forecast(plan.mailboxes, selected, plan);
  const missing = plan.required.some((id) => !selected.includes(id));
  const warnings = plan.missing + plan.overlap + plan.thread;
  const review = "/campaigns/" + plan.id + "/review";
  const window = plan.window;
  const next =
    window &&
    new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
      timeZone: window.timezone,
    }).format(new Date(window.start));
  return (
    <div className="launch">
      {(plan.invalid || !!warnings || !plan.eligible) && (
        <div role="alert" className="review-alert">
          <strong>
            {plan.invalid ||
              (warnings ? "Resolve these issues before launch" : "No eligible leads are left.")}
          </strong>
          {warnings > 0 && (
            <>
              <p className="my-1">
                {[
                  plan.missing && plan.missing + " missing personalization",
                  plan.overlap && plan.overlap + " active in another campaign",
                  plan.thread && plan.thread + " missing thread history",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {plan.examples.map((row) => (
                <div key={row.email} className="text-xs my-1">
                  {row.email} · {row.reason}
                </div>
              ))}
              <p className="muted text-xs mt-2">
                {plan.thread ? (
                  "Use an explicit subject to start a new thread when the previous email cannot be confirmed."
                ) : (
                  <>
                    Add a fallback like <code>{"{{firstName|there}}"}</code> or remove overlapping contacts.
                  </>
                )}
              </p>
            </>
          )}
          <div className="flex gap-4 flex-wrap mt-2 text-xs">
            <Link href={"/campaigns/" + plan.id + "/edit"}>Edit sequence</Link>
            <Link href={"/leads?campaign=" + plan.id}>Review leads</Link>
            {!!warnings && (
              <a href={review} download>
                Download issues
              </a>
            )}
          </div>
        </div>
      )}
      <header className="mb-3 flex flex-wrap gap-2 items-center justify-between">
        <h3 className="font-semibold">Sending mailboxes</h3>
        <Link className="text-violet-300 text-xs font-medium" href="/mailboxes">
          Manage mailboxes ↗
        </Link>
      </header>
      <BudgetLegend />
      <div className="launch-rows">
        {!plan.mailboxes.length && <p className="p-4 muted">Connect and enable a sending mailbox first.</p>}
        {[...plan.mailboxes]
          .sort(
            (a, b) => Number(b.outreachEnabled) - Number(a.outreachEnabled) || a.email.localeCompare(b.email),
          )
          .map((m) => {
            const required = plan.required.includes(m.id);
            if (!m.outreachReady)
              return (
                <div className="locked-row" key={m.id}>
                  <LockKeyhole size={14} />
                  <span>{m.email}</span>
                  <span>
                    {m.syncFailedAt
                      ? "Held · sync failed"
                      : m.warmupEnabled
                        ? "Warmup only · Day " + m.day
                        : "Outreach off"}
                  </span>
                </div>
              );
            return (
              <label key={m.id}>
                <input
                  type="checkbox"
                  name="sender"
                  value={m.id}
                  checked={selected.includes(m.id)}
                  disabled={required}
                  onChange={(e) =>
                    onChange(e.target.checked ? [...selected, m.id] : selected.filter((id) => id !== m.id))
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center flex-wrap justify-between gap-1 font-semibold">
                    <span>{m.email}</span>
                    <span className="text-violet-300">{m.available} available</span>
                  </span>
                  <BudgetMeter box={m} />
                  <span className="muted text-xs">
                    {m.used} used · {m.planned} planned · {m.reserved} reserved · {m.limit} daily limit
                    {m.shared && " · Shared login"}
                    {required && " · Required for follow-ups"}
                  </span>
                </span>
              </label>
            );
          })}
      </div>
      <div className="launch-result" aria-live="polite">
        <CalendarClock size={21} className="shrink-0 text-violet-300" />
        <div>
          <strong>
            {plan.deliveryPaused
              ? "Workspace delivery is paused"
              : missing
                ? "A follow-up mailbox is unavailable"
                : !selected.length
                  ? "Choose a sending mailbox"
                  : capacity + " campaign slots left today"}
          </strong>
          {window && !plan.deliveryPaused && (
            <p className="mt-1 text-xs">
              {window.open ? "Sending window open" : "Next window opens " + next}
            </p>
          )}
          <p className="mt-1 text-xs">
            {plan.deliveryPaused
              ? "Resume delivery in Settings first."
              : missing
                ? "Reconnect and enable the original mailbox before resuming."
                : starts +
                  " new contacts · " +
                  followups +
                  " follow-ups · " +
                  (waiting + plan.later) +
                  " later"}
          </p>
        </div>
      </div>
      <p className="muted text-xs leading-relaxed mt-2">
        Estimate through the next window or 00:00 UTC, whichever comes first. Other campaigns and replies
        share these slots.
        {plan.suppressed + plan.held > 0 && (
          <>
            {" "}
            {plan.suppressed} suppressed · {plan.held} held.{" "}
            {!warnings && (
              <a className="underline" href={review} download>
                Download exclusions
              </a>
            )}
          </>
        )}
      </p>
    </div>
  );
}
