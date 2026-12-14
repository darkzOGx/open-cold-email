"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Download,
  Info,
  MailOpen,
  Plus,
  Reply,
  Send,
} from "lucide-react";
import Papa from "papaparse";
import { compare, metrics, ranges, type Counts, type Point } from "@/lib/period";
import { outcomeLabels, type OutcomeCounts } from "@/lib/outcomes";
import type { Report } from "@/lib/report";
import { CampaignIcon } from "./CampaignIcon";
import { CampaignStatus } from "./CampaignControls";
import { EmailVolumeChart, series } from "./EmailVolumeChart";
import { Capacity, GettingStarted, type Today } from "./Capacity";
import { Modal } from "./Modal";
import styles from "./dashboard.module.css";

const cards = [
  {
    key: "sent",
    label: "Emails sent",
    icon: Send,
    series: "sent",
    note: "SENT events recorded in the email log, excluding replies and warmup. Sending doesn’t confirm delivery.",
  },
  {
    key: "openRate",
    label: "Open rate",
    icon: MailOpen,
    series: "opened",
    note: "Percentage of leads reached in this period with at least one recorded open in the same period. Mail clients can block or preload tracking images.",
  },
  {
    key: "replyRate",
    label: "Reply rate",
    icon: Reply,
    series: "replied",
    note: "Percentage of leads reached in this period with at least one recorded reply in the same period. Multiple replies from a lead count once.",
  },
  {
    key: "bounced",
    label: "Bounces",
    icon: CircleAlert,
    series: "bounced",
    note: "Recorded BOUNCED events only. Mailbox failures may be missing from this count.",
  },
] as const;
type Stat = (typeof cards)[number];
const number = (n: number) => n.toLocaleString("en-US");
const rate = (key: Stat["key"]) => key === "openRate" || key === "replyRate";
function value(counts: Counts, key: Stat["key"]) {
  const n = metrics(counts)[key];
  return n === null ? "—" : rate(key) ? n.toFixed(1) + "%" : number(n);
}

function Sparkline({ points, stat }: { points: Point[]; stat: Stat }) {
  const color = series[stat.series].color;
  const values = points.map((p) => metrics(p)[stat.key] ?? 0);
  if (values.length < 2 || !values.some(Boolean)) return null;
  const min = Math.min(...values),
    span = Math.max(...values) - min;
  const y = values.map((v) => (span ? 32 - ((v - min) * 27) / span : 20));
  const dx = 100 / (values.length - 1);
  const line = y.reduce(
    (path, v, i) =>
      i === 0
        ? "M0 " + v
        : path +
          " C" +
          (i - 0.5) * dx +
          " " +
          y[i - 1] +
          "," +
          (i - 0.5) * dx +
          " " +
          v +
          "," +
          i * dx +
          " " +
          v,
    "",
  );
  return (
    <svg aria-hidden="true" viewBox="0 0 100 42" preserveAspectRatio="none" className={styles.spark}>
      <defs>
        <linearGradient id={"spark-" + stat.key} x1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".26" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={line + " V42 H0 Z"} fill={"url(#spark-" + stat.key + ")"} />
      <path
        d={line}
        fill="none"
        vectorEffect="non-scaling-stroke"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Metric({ report, stat, onClick }: { report: Report; stat: Stat; onClick: () => void }) {
  const { key, label, icon: Icon } = stat;
  const { current, prior, days } = report;
  const change = compare(metrics(current)[key], metrics(prior)[key], rate(key));
  const positive = change !== null && (key === "bounced" ? change < 0 : change > 0);
  const color = series[stat.series].color;
  return (
    <button className={"panel " + styles.stat} onClick={onClick}>
      <div className={styles.label}>
        <span style={{ background: color + "19", color }}>
          <Icon size={16} />
        </span>
        {label}
      </div>
      <strong>{value(current, key)}</strong>
      <div className={styles.delta}>
        {days && change !== null ? (
          <>
            <span
              title={rate(key) ? "Change in percentage points" : "Relative change"}
              className={change === 0 ? "muted" : positive ? styles.up : styles.down}
            >
              {change !== 0 && (change > 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />)}
              {Math.abs(change)}
              {rate(key) ? " pp" : "%"}
            </span>
            <small>vs prev. {days}d</small>
          </>
        ) : (
          <small>{days ? "No comparison" : "All time"}</small>
        )}
      </div>
      <Sparkline points={report.points.slice(-14)} stat={stat} />
    </button>
  );
}

function download(report: Report) {
  const csv = Papa.unparse(
    report.points.map(({ date, sent, opened, replied, bounced, reached, readers, responders }) => ({
      date,
      sent,
      opened,
      replied,
      bounced,
      reached,
      readers,
      responders,
    })),
  );
  const a = document.createElement("a");
  a.download = "open-cold-email-" + (report.filter || "workspace") + "-" + (report.days || "all") + ".csv";
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function ReplyOutcomes({ report }: { report: Report }) {
  const counts = report.outcomes;
  if (!counts) return null;
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const entries = Object.keys(outcomeLabels) as (keyof OutcomeCounts)[];
  const params = new URLSearchParams({ replies: String(report.days) });
  if (report.filter) params.set("campaign", report.filter);
  return (
    <section className={"panel " + styles.outcomes} aria-label="Reply outcomes">
      <header>
        <h2>Reply outcomes</h2>
        {total > 0 && (
          <Link className={styles.textLink} href={"/unibox?" + params}>
            {number(total)} {total === 1 ? "conversation" : "conversations"} <ArrowRight size={14} />
          </Link>
        )}
      </header>
      <p className="muted">
        {total
          ? "Current labels for conversations that received a reply in this period. Each conversation counts once."
          : "When someone replies, set an outcome in Unibox to track it here."}
      </p>
      {total > 0 && (
        <>
          <div className={styles.outcomeBar} aria-hidden="true">
            {entries.map((key) => (
              <i key={key} data-outcome={key} style={{ flex: counts[key] }} />
            ))}
          </div>
          <div className={styles.labels}>
            {entries.map((key) => {
              const value = counts[key];
              const content = (
                <>
                  <span>
                    <i data-outcome={key} />
                    {outcomeLabels[key]}
                  </span>
                  <strong>{number(value)}</strong>
                </>
              );
              return value ? (
                <Link key={key} href={"/unibox?" + params + "&outcome=" + key} prefetch={false}>
                  {content}
                  <ChevronRight size={15} />
                </Link>
              ) : (
                <div key={key}>{content}</div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

function CampaignReport({ report, analytics }: { report: Report; analytics: boolean }) {
  const rows = analytics ? report.campaignRows : report.campaignRows.slice(0, 5);
  return (
    <section className={"panel " + styles.table}>
      <header>
        <h2>Campaign performance</h2>
        {!analytics && (
          <Link href="/campaigns" className={styles.textLink}>
            View all <ArrowRight size={14} />
          </Link>
        )}
      </header>
      {!rows.length ? (
        <div className="muted text-center p-10">Create your first campaign to see it here.</div>
      ) : (
        <div className="overflow-auto">
          <table>
            <thead>
              <tr>
                <th>Campaign</th>
                <th>Status</th>
                <th>Sent</th>
                <th>Reached</th>
                <th>Open rate</th>
                <th>Reply rate</th>
                {analytics && (
                  <>
                    <th>Replies</th>
                    <th>Bounces</th>
                  </>
                )}
                <th aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={"/campaigns/" + c.id}>
                      <CampaignIcon name={c.name} />
                      <span className="truncate">{c.name}</span>
                    </Link>
                  </td>
                  <td>
                    <CampaignStatus status={c.status} />
                  </td>
                  <td data-label="Sent">{number(c.sent)}</td>
                  <td data-label="Reached">{number(c.reached)}</td>
                  <td data-label="Open rate">
                    <div className={styles.progress}>
                      {value(c, "openRate")}
                      <span>
                        <i style={{ width: (metrics(c).openRate ?? 0) + "%" }} />
                      </span>
                    </div>
                  </td>
                  <td data-label="Reply rate">{value(c, "replyRate")}</td>
                  {analytics && (
                    <>
                      <td data-label="Replies">{number(c.replied)}</td>
                      <td data-label="Bounces">{number(c.bounced)}</td>
                    </>
                  )}
                  <td>
                    <Link aria-label={"Open " + c.name} href={"/campaigns/" + c.id}>
                      <ChevronRight className="muted" size={16} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function Dashboard({
  report,
  analytics = false,
  today,
}: {
  report: Report;
  analytics?: boolean;
  today?: Today;
}) {
  const router = useRouter();
  const [pending, transition] = useTransition();
  const [detail, setDetail] = useState<Stat>();
  const [info, setInfo] = useState(false);
  const { days, current, prior, filter } = report;
  const gettingStarted = today && !report.campaigns.length;
  function update(range: number, campaign?: string) {
    const params = new URLSearchParams({ range: String(range) });
    if (campaign) params.set("campaign", campaign);
    transition(() =>
      router.push((analytics ? "/analytics" : "/") + "?" + params.toString(), { scroll: false }),
    );
  }
  return (
    <div className={"page " + styles.dashboard} aria-busy={pending}>
      <header className="page-head">
        <div>
          <h1>{analytics ? "Analytics" : "Overview"}</h1>
          <p>
            {gettingStarted
              ? "Prepare your first campaign."
              : analytics
                ? "Compare engagement across campaigns."
                : "Campaign results and today’s mailbox capacity."}
          </p>
        </div>
        <div className={styles.actions}>
          {analytics && (
            <select
              className="field"
              aria-label="Campaign"
              value={filter || ""}
              onChange={(e) => update(days, e.target.value)}
            >
              <option value="">All campaigns</option>
              {report.campaigns.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {!gettingStarted && (
            <label className={"btn " + styles.range}>
              <CalendarDays size={15} />
              {days ? "Last " + days + " days" : "All time"}
              <ChevronDown size={14} />
              <select
                aria-label="Date range"
                value={days}
                onChange={(e) => update(Number(e.target.value), filter)}
              >
                {ranges.map((n) => (
                  <option key={n} value={n}>
                    {n ? "Last " + n + " days" : "All time"}
                  </option>
                ))}
              </select>
            </label>
          )}
          {analytics ? (
            <button className="btn primary" onClick={() => download(report)}>
              <Download size={15} />
              Export CSV
            </button>
          ) : (
            <Link href="/campaigns/new" className="btn primary">
              <Plus size={17} />
              New campaign
            </Link>
          )}
        </div>
      </header>
      {gettingStarted ? (
        <div className={styles.center}>
          <GettingStarted stats={today} />
          <Capacity stats={today} feed={report.activity} />
        </div>
      ) : (
        <>
          <div className={styles.cards}>
            {cards.map((stat) => (
              <Metric key={stat.key} stat={stat} report={report} onClick={() => setDetail(stat)} />
            ))}
          </div>
          <div className={analytics ? styles.full : styles.center}>
            <EmailVolumeChart data={report.points} monthly={!days} analytics={analytics} />
            {today && <Capacity stats={today} feed={report.activity} />}
          </div>
          {analytics && <ReplyOutcomes report={report} />}
          <CampaignReport report={report} analytics={analytics} />
          <button
            className="muted inline-flex gap-1.5 items-center text-xs hover:text-white"
            onClick={() => setInfo(true)}
          >
            <Info size={14} />
            How metrics are calculated
          </button>
        </>
      )}
      {info && (
        <Modal title="About these metrics" onClose={() => setInfo(false)}>
          <div className="muted space-y-4 leading-relaxed">
            <p>
              Periods include today in UTC.{" "}
              {days
                ? "The comparison covers the preceding " + days + " days."
                : "All time uses monthly buckets and has no comparison."}
            </p>
            <p>
              The chart counts logged events, including repeated opens and replies. The cards and campaign
              rates count each reached lead once per period. Percentage point changes are marked “pp”. Small
              charts show up to 14 recent intervals.
            </p>
            {analytics && (
              <p>
                Reply outcomes use the current label on every remaining conversation that received a reply in
                the period, even if its first message was sent earlier. Automated notices are excluded.
                Changing a label will also update past reports.
              </p>
            )}
            <p>
              Recent activity always shows the latest events. Warmup checks and outbound replies are excluded
              from the performance report.
            </p>
          </div>
        </Modal>
      )}
      {detail && (
        <Modal title={detail.label} onClose={() => setDetail(undefined)}>
          <p className="muted leading-relaxed">{detail.note}</p>
          <div className="grid grid-cols-2 gap-4 my-5">
            {[current, ...(days ? [prior] : [])].map((counts, i) => (
              <div key={i}>
                <small className="muted">
                  {days ? (i ? "Previous " : "Last ") + days + " days" : "All time"}
                </small>
                <div className="text-3xl font-semibold">{value(counts, detail.key)}</div>
                {rate(detail.key) && (
                  <p className="muted mt-1 text-xs">
                    {number(detail.key === "openRate" ? counts.readers : counts.responders)} of{" "}
                    {number(counts.reached)} leads
                  </p>
                )}
              </div>
            ))}
          </div>
          <div className="max-h-[35vh] overflow-y-auto">
            {report.points
              .slice()
              .reverse()
              .map((p) => (
                <div key={p.date} className="flex justify-between border-t border-white/10 py-2 tabular-nums">
                  <span className="muted">{days ? p.date : p.date.slice(0, 7)}</span>
                  {value(p, detail.key)}
                </div>
              ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
