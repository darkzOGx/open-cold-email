"use client";
import { useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import Papa from "papaparse";
import {
  Mail,
  Flame,
  Globe2,
  History,
  Search,
  SlidersHorizontal,
  ArrowRight,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  MailPlus,
} from "lucide-react";
import { useWorkspace } from "./LayoutWrapper";
import { MailboxPolicy, Ramp } from "./MailboxPolicy";
import { EmailAccountForm } from "./EmailAccountForm";
import { BudgetLegend, BudgetMeter } from "./BudgetMeter";
import type { RoutingDay } from "@/lib/metrics";
import type { MailboxBudget } from "@/lib/mailboxes";
import { summarizeFleet } from "@/lib/fleet";

type Event = { id: string; from: string; to: string; at: string; reply: boolean; result: string };
type Import = { email: string; day: number; lastReset: string };
const views = [
  ["accounts", "Mailboxes", Mail],
  ["warmup", "Warmup", Flame],
  ["domains", "Domains", Globe2],
  ["activity", "Activity", History],
] as const;

function download(name: string, data: object[]) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([Papa.unparse(data, { escapeFormulae: true })], { type: "text/csv;charset=utf-8" }),
  );
  a.download = "oce-" + name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function RoutingHistory({ week }: { week: RoutingDay[] }) {
  const attempts = week.reduce((n, d) => n + d.attempts, 0);
  const observed = week.reduce((n, d) => n + d.observed, 0);
  const high = Math.max(1, ...week.map((d) => d.attempts));
  return (
    <section className="panel routing-history" aria-label="Routing checks over seven days">
      <div>
        <h2 className="flex items-center gap-2 text-[13px] font-medium">
          <Flame className="warm-ink" size={17} /> Routing checks
        </h2>
        <p className="my-2">
          <strong>{observed.toLocaleString("en-US")}</strong> of {attempts.toLocaleString("en-US")} observed
        </p>
        <p className="muted text-xs leading-relaxed">
          All mailboxes · Last 7 days, UTC
          <br />
          Counts original checks matched by IMAP. Receipts are excluded.
        </p>
      </div>
      <ol>
        {week.map((d) => {
          const date = new Date(d.date).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
          const title = d.date + " · " + d.observed + " observed out of " + d.attempts + " attempts";
          return (
            <li key={d.date} title={title}>
              <span className="sr-only">{title}</span>
              <span aria-hidden="true" className="routing-bar">
                <i style={{ height: (d.attempts * 100) / high + "%" }} />
                <i style={{ height: (d.observed * 100) / high + "%" }} />
              </span>
              <span aria-hidden="true">{date}</span>
              <b aria-hidden="true">{d.observed}</b>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function MailboxHub({
  mailboxes,
  googleEnabled,
  paused,
  recent,
  archive,
  historyCount,
  week,
}: {
  week: RoutingDay[];
  mailboxes: MailboxBudget[];
  googleEnabled: boolean;
  paused: boolean;
  recent: Event[];
  archive: Import[];
  historyCount: number;
}) {
  const { demo, workers } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const [edit, select] = useState<string>();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [filter, setFilter] = useState("all");
  const view = views.find((v) => v[0] === params.get("view"))?.[0] ?? "accounts";
  const active = mailboxes.find((m) => m.id === edit);
  const match = (str: string) => str.toLowerCase().includes(query.trim().toLowerCase());
  const boxes = mailboxes
    .filter(
      (m) =>
        match(m.email + " " + (m.name ?? "")) &&
        (filter === "all" ||
          (filter === "campaigns"
            ? m.outreachEnabled
            : filter === "warming"
              ? m.warmupEnabled
              : !!m.syncFailedAt)),
    )
    .sort((a, b) => a.email.localeCompare(b.email));
  const stats = summarizeFleet(mailboxes);
  const domains = [...new Set(mailboxes.map((m) => m.domain))].sort().filter(match);
  const activity = recent.filter((r) => match(r.from + " " + r.to + " " + r.result));
  const redirect = params.get("mailbox");
  const list = view === "accounts" || view === "warmup";
  const data = list
    ? boxes.map(
        ({
          email,
          domain,
          provider,
          outreachEnabled,
          warmupEnabled,
          day,
          limit,
          used,
          planned,
          reserved,
          shared,
          available,
        }) => ({
          email,
          domain,
          provider,
          outreachEnabled,
          warmupEnabled,
          day,
          limit,
          used,
          planned,
          reserved,
          shared,
          available,
        }),
      )
    : view === "activity"
      ? activity
      : domains.map((domain) => ({
          domain,
          ...summarizeFleet(mailboxes.filter((m) => m.domain === domain)),
        }));
  return (
    <div className="page mailbox-hub space-y-6">
      <header className="page-head">
        <div>
          <h1>Mailboxes</h1>
          <p>Set sending limits, follow warmup and check incoming mail.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button
            className="btn"
            onClick={() => router.refresh()}
            aria-label="Refresh data"
            title="Refresh data"
          >
            <RefreshCw size={15} />
          </button>
          <button className="btn" disabled={!data.length} onClick={() => download(view, data)}>
            <Download size={15} />
            Export CSV
          </button>
          <EmailAccountForm googleEnabled={googleEnabled} />
        </div>
      </header>
      {!demo && redirect && (
        <p role="status" className="panel p-4">
          {redirect === "connected"
            ? "Google mailbox connected. Enable outreach or warmup in its policy."
            : redirect === "consent"
              ? "Choose a verified Google account and grant mail access."
              : "Couldn’t connect Google. Check IMAP and SMTP access."}
        </p>
      )}
      {(paused || (!demo && !workers)) && (
        <Link className="status-line" href="/settings">
          <AlertCircle size={16} />
          {paused ? "Workspace delivery paused." : "Delivery workers are off."} Review settings{" "}
          <ArrowRight size={14} />
        </Link>
      )}
      {stats.errors > 0 && (
        <Link className="status-line" href="/unibox">
          <AlertCircle size={16} />
          Delivery is held on mailboxes with sync errors. Retry sync in Unibox <ArrowRight size={14} />
        </Link>
      )}
      <nav className="subnav" aria-label="Mailbox views">
        {views.map(([id, label, Icon]) => (
          <Link
            key={id}
            href={id === "accounts" ? "/mailboxes" : "/mailboxes?view=" + id}
            onClick={() => {
              setQuery("");
              setFilter("all");
            }}
            aria-current={view === id ? "page" : undefined}
          >
            <Icon size={15} />
            {label}
          </Link>
        ))}
      </nav>
      {!mailboxes.length ? (
        <section className="panel p-9 text-center">
          <MailPlus className="text-violet-300 mx-auto mb-4" size={30} />
          <h2 className="font-semibold text-lg">Connect your first mailbox</h2>
          <p className="muted mt-2 mx-auto max-w-lg">
            Choose Add mailbox to verify outgoing and incoming mail. Delivery stays off until you explicitly
            enable a mailbox and a workflow.
          </p>
        </section>
      ) : (
        <>
          {list && (
            <div className="fleet-cards">
              <section className="panel">
                <header>
                  <Mail size={16} /> Connected
                </header>
                <strong>
                  {mailboxes.length}
                  <small>
                    on {stats.domains} {stats.domains === 1 ? "domain" : "domains"}
                  </small>
                </strong>
                <p>
                  {stats.errors ? stats.errors + " sync errors" : stats.senders + " enabled for campaigns"}
                </p>
              </section>
              <section className="panel">
                <header>
                  <Flame size={17} className="warm-ink" /> Warmup
                </header>
                <strong>
                  {stats.warming}
                  <small>enrolled</small>
                </strong>
                <p>
                  {stats.waiting
                    ? stats.waiting + " waiting for a peer"
                    : stats.checks + " checks attempted today"}
                </p>
              </section>
              <section className="panel">
                <header>
                  <CheckCircle2 size={16} /> Available today
                </header>
                <strong>
                  {stats.available.toLocaleString("en-US")}
                  <small>campaign slots</small>
                </strong>
                <p>Across distinct SMTP logins · UTC</p>
              </section>
            </div>
          )}
          {view === "activity" && <RoutingHistory week={week} />}
          <section className="panel fleet-table">
            <header className="fleet-tools">
              <div>
                <h2>
                  {list
                    ? view === "warmup"
                      ? "28-day warmup plan"
                      : "Mailbox capacity"
                    : view === "domains"
                      ? "Domains"
                      : "Warmup activity"}
                </h2>
                {view === "activity" && (
                  <p className="muted text-xs mt-1">
                    Latest 100 attempts · Observed means matched in the receiving inbox.
                  </p>
                )}
              </div>
              <div className="flex gap-2 flex-wrap">
                <label className="relative flex-1 min-w-0">
                  <Search size={15} className="absolute left-3 top-3 muted" />
                  <input
                    className="field !pl-9 w-full"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    aria-label="Search mailboxes"
                    type="search"
                    placeholder={view === "domains" ? "Search domains" : "Search mailboxes"}
                  />
                </label>
                {list && (
                  <select
                    className="field"
                    aria-label="Filter mailboxes"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="all">All mailboxes</option>
                    <option value="campaigns">Campaigns</option>
                    <option value="warming">Warmup on</option>
                    <option value="errors">Sync errors</option>
                  </select>
                )}
              </div>
            </header>
            {view === "accounts" && (
              <div className="mb-4 px-5">
                <BudgetLegend />
              </div>
            )}
            {list && (
              <div className="mailbox-row table-labels">
                <span>Mailbox</span>
                <span>{view === "warmup" ? "Weekday schedule" : "Daily capacity"}</span>
                <span>Warmup</span>
                <span>{view === "warmup" ? "Checks today" : "Campaigns"}</span>
                <span />
              </div>
            )}
            {list &&
              boxes.map((m) => (
                <button
                  key={m.id}
                  className="mailbox-row"
                  onClick={() => select(m.id)}
                  title={"Manage " + m.email}
                >
                  <span className="mailbox-contact">
                    <span className="mail-initial" aria-hidden="true">
                      {(m.name || m.email)[0].toUpperCase()}
                    </span>
                    <span className="min-w-0">
                      <strong className="block truncate">
                        <span className="sr-only">Manage </span>
                        {m.email}
                      </strong>
                      <small className={m.syncFailedAt ? "text-rose-300" : "muted"}>
                        {m.syncFailedAt ? "Sync failed" : m.provider === "GMAIL" ? "Google" : m.provider}
                        {m.shared && " · Shared login"}
                      </small>
                    </span>
                  </span>
                  {view === "warmup" ? (
                    <Ramp day={m.warmupEnabled ? m.day : 0} cap={m.warmupCap} />
                  ) : (
                    <span className="meter-box">
                      <span className="flex justify-between gap-2 flex-wrap">
                        <strong>
                          {m.used} / {m.limit} used
                        </strong>
                        <small>{m.available} free</small>
                      </span>
                      <BudgetMeter box={m} />
                    </span>
                  )}
                  <span className="mail-stage">
                    <small className="mobile-caption">Warmup</small>
                    <span className={m.warmupEnabled ? "warm-ink" : "muted"}>
                      {m.warmupEnabled && <Flame size={14} />}
                      {m.warmupEnabled
                        ? !m.peers.length
                          ? "No peer"
                          : m.day > 28
                            ? "Steady"
                            : "Day " + m.day + " of 28"
                        : "Off"}
                    </span>
                  </span>
                  <span className="mail-stage">
                    <small className="mobile-caption">{view === "warmup" ? "Checks" : "Campaigns"}</small>
                    {view === "warmup" ? (
                      <span>{m.checks} attempts</span>
                    ) : (
                      <span className={m.outreachEnabled ? "stage-on" : "muted"}>
                        {m.outreachEnabled && <CheckCircle2 size={14} />}
                        {m.outreachEnabled ? "Enabled" : "Off"}
                      </span>
                    )}
                  </span>
                  <SlidersHorizontal size={16} className="muted" />
                </button>
              ))}
            {view === "domains" &&
              domains.map((domain) => {
                const group = mailboxes.filter((m) => m.domain === domain);
                const sum = summarizeFleet(group);
                return (
                  <Link
                    key={domain}
                    className="domain-row"
                    href={"/mailboxes?q=" + encodeURIComponent("@" + domain)}
                    onClick={() => {
                      setQuery("@" + domain);
                      setFilter("all");
                    }}
                  >
                    <strong>
                      <Globe2 size={17} />
                      {domain}
                    </strong>
                    <span>{group.length} connected</span>
                    <span>{sum.warming} warming</span>
                    <span>{sum.errors ? sum.errors + " sync errors" : sum.senders + " for campaigns"}</span>
                    <ChevronRight size={16} />
                  </Link>
                );
              })}
            {view === "activity" &&
              activity.map((r) => (
                <div className="activity-row" key={r.id}>
                  <span className="muted">
                    {new Date(r.at).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: "UTC",
                      hour12: false,
                    })}{" "}
                    UTC
                  </span>
                  <span>{r.reply ? "Receipt" : "Check"}</span>
                  <strong>{r.from}</strong>
                  <strong>→ {r.to}</strong>
                  <span
                    className={
                      r.result === "Observed"
                        ? "stage-on"
                        : r.result === "Unconfirmed"
                          ? "text-rose-300"
                          : "muted"
                    }
                  >
                    {r.result}
                  </span>
                </div>
              ))}
            {!data.length && (
              <p className="p-8 text-center muted">
                {view === "activity" && !query ? "Warmup attempts will appear here." : "No matching records."}
              </p>
            )}
          </section>
          {view === "warmup" && (
            <p className="muted text-[13px]">
              Weekdays from 07:00 to 19:00 UTC. Weekends count toward the 28 days. Progress shows the
              schedule. Check Activity for observed routing checks.
            </p>
          )}
          {view === "accounts" && (
            <p className="muted text-[13px]">
              Select a mailbox to change its policy. Addresses sharing one SMTP login also share the same
              limit. Budgets reset at midnight UTC.
            </p>
          )}
        </>
      )}
      {(archive.length > 0 || historyCount > 0) && (
        <details className="panel p-5">
          <summary className="font-medium cursor-pointer">
            Imported warmup history · {archive.length} identities · {historyCount} events
          </summary>
          <p className="muted my-3">
            Read-only archive. Connect each address separately to start a new plan.
          </p>
          <a className="btn" href="/mailboxes/history" download>
            Export history
          </a>
          <div className="mt-4 max-h-64 overflow-auto">
            {archive.map((r) => (
              <p className="text-[13px] py-2 break-words" key={r.email}>
                {r.email} · Day {r.day} · Last reset {r.lastReset}
              </p>
            ))}
          </div>
        </details>
      )}
      {active && <MailboxPolicy box={active} close={() => select(undefined)} />}
    </div>
  );
}
