"use client";
import Link from "next/link";
import {
  ArrowRight,
  ChevronRight,
  Flame,
  MailCheck,
  ListPlus,
  Send,
  Settings2,
  CircleCheck,
  CircleAlert,
} from "lucide-react";
import type { summarizeFleet } from "@/lib/fleet";
import type { Report } from "@/lib/report";
import { RecentActivity } from "./RecentActivity";
import { useWorkspace } from "./LayoutWrapper";
import styles from "./dashboard.module.css";

export type Today = ReturnType<typeof summarizeFleet> & { deliveryPaused: boolean };

const format = (value: number) => value.toLocaleString("en-US");

export function Capacity({ stats, feed }: { stats: Today; feed: Report["activity"] }) {
  const { demo, workers } = useWorkspace();
  const { senders, limit, used, planned, reserved, available, warming, waiting, errors, deliveryPaused } =
    stats;
  const paused = deliveryPaused || (!workers && !demo);
  const sections = [
    { value: used, color: "var(--budget-used)", name: "Used" },
    { value: planned, color: "var(--budget-warm)", name: "Warmup planned" },
    { value: reserved, color: "var(--budget-reply)", name: "Reply reserve" },
    { value: available, color: "var(--budget-free)", name: "Available" },
  ];
  const total = Math.max(used, limit, 1);
  const issue = errors
    ? errors + (errors === 1 ? " sync error" : " sync errors")
    : waiting
      ? waiting + " waiting for a warmup partner"
      : "";
  return (
    <section className={"panel " + styles.capacity}>
      <header>
        <h2>Today’s capacity</h2>
        <RecentActivity key={feed[0]?.id} feed={feed} />
      </header>
      {senders ? (
        <>
          <Link className={styles.gauge} href="/mailboxes" title="View daily limits across enabled mailboxes">
            <svg viewBox="0 0 220 114" aria-hidden>
              {sections.map(({ value, color, name }, i) => {
                const start = sections.slice(0, i).reduce((n, s) => n + s.value, 0);
                if (!value) return null;
                const length = (100 * value) / total;
                return (
                  <path
                    d="M 12 108 A 98 98 0 0 1 208 108"
                    pathLength="100"
                    key={name}
                    fill="none"
                    stroke={color}
                    strokeWidth="17"
                    strokeDasharray={Math.max(length * 0.65, length - 0.65) + " 100"}
                    strokeDashoffset={(-100 * start) / total}
                  />
                );
              })}
            </svg>
            <div>
              <strong>{format(available)}</strong>
              <span className="muted">of {format(limit)} available</span>
            </div>
          </Link>
          <dl>
            {sections.slice(0, 3).map((s) => (
              <div key={s.name}>
                <dt>
                  <i style={{ background: s.color }} />
                  {s.name}
                </dt>
                <dd>{format(s.value)}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <div className="m-auto text-center text-sm py-6">
          <MailCheck className="text-violet-300 mx-auto mb-3" size={24} />
          <p className="muted mb-4">
            {errors
              ? "Check inbox sync and mailbox settings before sending."
              : "Enable outreach on a mailbox to see your daily capacity."}
          </p>
          <Link href="/mailboxes" className={styles.textLink}>
            Manage mailboxes <ArrowRight size={14} />
          </Link>
        </div>
      )}
      <Link
        className={styles.warming}
        href={paused ? "/settings" : errors ? "/mailboxes" : "/mailboxes?view=warmup"}
      >
        {paused || issue ? <CircleAlert size={16} /> : <Flame size={17} />}
        <span>
          {paused
            ? deliveryPaused
              ? "Delivery paused"
              : "Delivery workers off"
            : issue ||
              (warming
                ? warming + (warming === 1 ? " mailbox warming" : " mailboxes warming")
                : "Set up warmup")}
        </span>
        <ChevronRight size={15} className="ml-auto" />
      </Link>
    </section>
  );
}

export function GettingStarted({ stats }: { stats: Today }) {
  const { workers } = useWorkspace();
  const steps = [
    {
      icon: MailCheck,
      label: "Connect a mailbox",
      href: "/mailboxes",
      done: stats.connected > 0,
      note: "Verify SMTP and IMAP. Set a daily limit and reserve room for replies.",
    },
    {
      icon: ListPlus,
      label: "Import your contacts",
      href: "/leads",
      done: false,
      note: "Upload a CSV or add a contact. Leads stay in a draft until launch.",
    },
    {
      icon: Send,
      label: "Create a campaign",
      href: "/campaigns/new",
      done: false,
      note: "Write one message or a sequence, preview personalization and choose a schedule.",
    },
    {
      icon: Settings2,
      label: "Check delivery settings",
      href: "/settings",
      done: workers && !stats.deliveryPaused,
      note: "Review the worker status before your first launch. You choose the sending mailboxes.",
    },
  ];
  return (
    <section className={"panel " + styles.start}>
      <h2>Set up your workspace</h2>
      <p className="muted text-sm mt-1">Save a draft at any time. Warmup and AI are optional.</p>
      {steps.map(({ icon: Icon, href, label, note, done }) => (
        <Link key={href} href={href}>
          <span>{done ? <CircleCheck size={20} /> : <Icon size={20} />}</span>
          <div>
            <strong>{label}</strong>
            <p className="muted">{note}</p>
          </div>
          <ChevronRight className="muted ml-auto shrink-0" size={16} />
        </Link>
      ))}
    </section>
  );
}
