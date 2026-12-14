import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CalendarClock, ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { deliveryPlan } from "@/actions/plan";
import { CampaignStatus } from "@/components/CampaignControls";
import { PlanPreview } from "@/components/PlanPreview";

const states = { eligible: "Eligible now", waiting: "Waiting", review: "Needs review" };
const format = (n: number) => n.toLocaleString("en-US");

export default async function PlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; page?: string; state?: string }>;
}) {
  const { id } = await params;
  const filters = await searchParams;
  if (!(await prisma.campaign.findUnique({ where: { id }, select: { id: true } }))) notFound();
  const plan = await deliveryPlan(id, filters);
  const base = "/campaigns/" + id;
  const all = Object.values(plan.counts).reduce((n, c) => n + c, 0);
  const status = filters.state && Object.hasOwn(states, filters.state) ? filters.state : "";
  function href(state: string, page = 1) {
    const params = new URLSearchParams();
    if (state) params.set("state", state);
    if (page > 1) params.set("page", page.toString());
    if (filters.q) params.set("q", filters.q);
    return base + "/plan?" + params;
  }
  const tabs = [
    ["", "All", all],
    ...Object.entries(plan.counts).map(([s, count]) => [s, states[s as keyof typeof states], count] as const),
  ] as const;
  return (
    <div className="page space-y-5">
      <Link className="inline-flex items-center gap-2 muted text-sm" href={base}>
        <ArrowLeft size={15} />
        Back to campaign
      </Link>
      <header className="page-head">
        <div className="min-w-0">
          <h1>Delivery plan</h1>
          <div className="flex flex-wrap gap-3 mt-2 items-center">
            <span className="muted break-all">{plan.name}</span>
            <CampaignStatus status={plan.status} />
          </div>
        </div>
        <a href={base + "/review?all=1"} download className="btn">
          <Download size={15} />
          Export full plan
        </a>
      </header>
      <section className="panel px-5 py-4 flex gap-3 items-start">
        <CalendarClock size={20} className="text-violet-300 mt-1 shrink-0" />
        <div>
          <h2 className="font-semibold">
            {plan.open
              ? "Sending window open"
              : plan.next
                ? "Next window opens " + plan.next
                : "Set a sending window"}
            <span className="muted font-normal">
              {" "}
              · {plan.senders} {plan.senders === 1 ? "sender" : "senders"} enabled for this campaign
            </span>
          </h2>
          <p className="muted text-[13px] leading-relaxed mt-1">
            Each remaining contact’s next step, checked against the current schedule and mailbox limits.
            Eligibility can change as other messages use capacity. Previewing a message never queues it.
          </p>
        </div>
      </section>
      <section className="panel">
        <div className="flex gap-4 items-center flex-wrap justify-between px-5 py-4">
          <nav className="plan-tabs" aria-label="Plan status">
            {tabs.map(([state, label, count]) => (
              <Link
                key={state}
                scroll={false}
                href={href(state)}
                aria-current={status === state ? "page" : undefined}
              >
                {label} <span>{format(count)}</span>
              </Link>
            ))}
          </nav>
          <form method="get" action={base + "/plan"} className="flex gap-2 min-w-0">
            {status && <input type="hidden" name="state" value={status} />}
            <label className="relative min-w-0">
              <Search className="absolute top-3 left-3 muted" size={15} />
              <input
                type="search"
                name="q"
                aria-label="Find a contact"
                className="field w-full !pl-9"
                defaultValue={filters.q}
                placeholder="Find an email"
              />
            </label>
            <button className="btn">Find</button>
          </form>
        </div>
        <div className="plan-row plan-head">
          <span>Contact</span>
          <span>Sender</span>
          <span>Next step</span>
          <span>Sending status</span>
          <span />
        </div>
        {plan.rows.map((row) => (
          <div className="plan-row" key={row.id}>
            <Link
              className="hover:underline font-medium"
              href={"/leads?campaign=" + id + "&q=" + encodeURIComponent(row.email)}
            >
              {row.email}
            </Link>
            <span className="muted">{row.sender}</span>
            <span>Step {row.step}</span>
            <div>
              <strong className={"plan-tag " + row.state}>{states[row.state]}</strong>
              <p className="muted mt-1 text-xs">
                {row.reason}
                {row.due &&
                  row.reason === "Scheduled for later" &&
                  " · " +
                    new Date(row.due).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                      timeZone: "UTC",
                      timeZoneName: "short",
                    })}
              </p>
            </div>
            <PlanPreview id={row.id} email={row.email} campaignId={id} />
          </div>
        ))}
        {!plan.rows.length && (
          <div className="p-12 text-center muted">
            {filters.q || status ? "No matching contacts." : "There are no remaining contacts to schedule."}
            <Link className="block text-violet-300 mt-3" href={filters.q || status ? base + "/plan" : base}>
              {filters.q || status ? "Clear filters" : "Back to campaign"}
            </Link>
          </div>
        )}
        {plan.pages > 1 && (
          <footer className="flex justify-end items-center gap-3 border-t border-white/10 p-4 text-xs">
            {plan.page > 1 && (
              <Link className="btn icon" href={href(status, plan.page - 1)} aria-label="Previous page">
                <ChevronLeft size={16} />
              </Link>
            )}
            <span className="muted">
              Page {plan.page} of {format(plan.pages)}
            </span>
            {plan.page < plan.pages && (
              <Link className="btn icon" href={href(status, plan.page + 1)} aria-label="Next page">
                <ChevronRight size={16} />
              </Link>
            )}
          </footer>
        )}
      </section>
    </div>
  );
}
