"use client";

import { useState } from "react";
import { AlarmClock, BellPlus, SlidersHorizontal, Tag } from "lucide-react";
import { Modal } from "./Modal";
import { ranges } from "@/lib/period";
import { outcomeName, outcomes, outcomeLabels, type InboxFilters } from "@/lib/outcomes";
import { setOutcome, setReminder, type InboxThread } from "@/actions/inbox";

export type FilterOptions = {
  campaigns: { id: string; name: string }[];
  mailboxes: { id: string; email: string }[];
};

export function FilterButton({
  filters,
  options,
  apply,
}: {
  filters: InboxFilters;
  options: FilterOptions;
  apply: (next: InboxFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const active = Object.values(filters).filter(Boolean).length;
  return (
    <>
      <button
        className={"btn " + (active ? "primary" : "icon")}
        aria-label={active ? "Filter conversations · " + active + " active" : "Filter conversations"}
        title="Filter conversations"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal size={16} />
        {active || null}
      </button>
      {open && (
        <Modal title="Filter conversations" onClose={() => setOpen(false)}>
          <form
            className="space-y-4 text-sm"
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              apply({
                campaign: String(values.get("campaign") || ""),
                mailbox: String(values.get("mailbox") || ""),
                outcome: String(values.get("outcome") || ""),
                replies: String(values.get("replies") || ""),
                scheduled: values.has("scheduled"),
              });
              setOpen(false);
            }}
          >
            <label className="block">
              Campaign
              <select name="campaign" className="field mt-2 w-full" defaultValue={filters.campaign}>
                <option value="">All campaigns</option>
                {options.campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Mailbox
              <select name="mailbox" className="field mt-2 w-full" defaultValue={filters.mailbox}>
                <option value="">All mailboxes</option>
                {options.mailboxes.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.email}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Outcome
              <select name="outcome" className="field mt-2 w-full" defaultValue={filters.outcome}>
                <option value="">All outcomes</option>
                {Object.entries(outcomeLabels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Replies received
              <select name="replies" className="field mt-2 w-full" defaultValue={filters.replies}>
                <option value="">All messages, including automated notices</option>
                {ranges.map((n) => (
                  <option key={n} value={n}>
                    {n ? "Last " + n + " days" : "All time · replies only"}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex gap-2 items-center">
              <input name="scheduled" type="checkbox" defaultChecked={filters.scheduled} />
              With a reminder
            </label>
            <div className="flex justify-between pt-3">
              <button
                className="btn"
                type="button"
                onClick={() => {
                  apply({});
                  setOpen(false);
                }}
              >
                Clear filters
              </button>
              <button className="btn primary" type="submit">
                Apply filters
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

function dateInput(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function Triage({
  thread,
  update,
  timeZone,
}: {
  thread: InboxThread;
  update: (next: Partial<InboxThread>) => void;
  timeZone: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [when, setWhen] = useState("");
  const reminder = thread.remindAt && new Date(thread.remindAt);
  const label = reminder
    ? reminder.toLocaleString("en-US", {
        timeZone,
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "Remind me";

  async function save(next: { remindAt: string | null } | { outcome: string | null }) {
    setError("");
    setPending(true);
    try {
      if ("remindAt" in next) await setReminder(thread.id, thread.incomingId, next.remindAt);
      else await setOutcome(thread.id, next.outcome);
      update(next);
      window.dispatchEvent(new Event("oce:inbox"));
      setOpen(false);
    } catch {
      setError("Couldn’t save. Check the time and refresh this conversation.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="triage">
      <span title={thread.campaign + " · " + thread.mailbox} className="truncate muted text-xs">
        {thread.campaign} · {thread.mailbox}
      </span>
      <div className="flex gap-2 items-center flex-wrap">
        {thread.automatic ? (
          <span className="muted text-xs">Automated notice</span>
        ) : (
          ["REPLIED", "COMPLETED"].includes(thread.status) && (
            <>
              <label className={"triage-button " + (thread.outcome ? "labeled" : "")}>
                <Tag size={13} />
                {outcomeName(thread.outcome) || "Set outcome"}
                <select
                  aria-label="Conversation outcome"
                  value={thread.outcome ?? ""}
                  disabled={pending}
                  onChange={(e) => save({ outcome: e.target.value || null })}
                >
                  <option value="">No outcome</option>
                  {Object.entries(outcomes).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              {thread.status === "REPLIED" && !thread.replyUnavailable && (
                <button
                  disabled={pending}
                  className={"triage-button " + (reminder ? "labeled" : "")}
                  title="Set reminder"
                  onClick={() => {
                    setError("");
                    setWhen(dateInput(reminder || new Date(Date.now() + 86_400_000)));
                    setOpen(true);
                  }}
                >
                  <BellPlus size={14} />
                  {label}
                </button>
              )}
            </>
          )
        )}
      </div>
      {error && !open && (
        <p role="alert" className="text-rose-300 text-xs">
          {error}
        </p>
      )}
      {open && (
        <Modal title="Follow-up reminder" onClose={() => !pending && setOpen(false)}>
          <form
            className="text-sm space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const t = new Date(when);
              if (!(+t > Date.now())) {
                setError("Choose a future date and time.");
                return;
              }
              void save({ remindAt: t.toISOString() });
            }}
          >
            <p className="muted">
              This thread will appear in Due unless a new reply arrives first. No email will be sent.
            </p>
            <div className="flex gap-2 flex-wrap">
              {[
                ["In 2 hours", 2],
                ["Tomorrow", 24],
                ["In a week", 168],
              ].map(([name, hours]) => (
                <button
                  type="button"
                  key={name}
                  className="btn"
                  onClick={() => {
                    const date = new Date();
                    date.setHours(date.getHours() + Number(hours));
                    setWhen(dateInput(date));
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            <label className="block">
              Date and time · {timeZone}
              <input
                type="datetime-local"
                name="reminder"
                className="field w-full min-w-0 mt-2"
                value={when}
                onChange={(e) => setWhen(e.target.value)}
                required
              />
            </label>
            {error && (
              <p role="alert" className="text-rose-300">
                {error}
              </p>
            )}
            <div className="flex gap-2 flex-wrap justify-end">
              {reminder && (
                <button
                  type="button"
                  className="btn"
                  disabled={pending}
                  onClick={() => save({ remindAt: null })}
                >
                  Remove
                </button>
              )}
              <button className="btn primary" disabled={pending} type="submit">
                <AlarmClock size={15} />
                Save reminder
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
