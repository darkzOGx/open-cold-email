import Link from "next/link";
import { ArrowUpRight, Bot, Mailbox, ShieldCheck, Settings2 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { demo } from "@/lib/demo";
import { SenderRecovery } from "@/components/SenderRecovery";
import { DeliverySwitch } from "@/components/DeliverySwitch";

export default async function Settings() {
  const workspace = await prisma.workspace.findFirstOrThrow({
    select: {
      id: true,
      deliveryPaused: true,
      replyGuyConfig: { select: { enabled: true } },
      _count: { select: { emailAccounts: { where: { disconnectedAt: null } }, campaigns: true } },
    },
  });
  const choice = {
    where: { workspaceId: workspace.id },
    select: { id: true, name: true },
    orderBy: { name: "asc" as const },
  };
  const [templates, groups] = await Promise.all([
    prisma.senderTemplate.findMany(choice),
    prisma.senderLeadGroup.findMany(choice),
  ]);
  const workers = process.env.WORKERS_ENABLED === "true";
  return (
    <div className="page space-y-6">
      <header className="page-head">
        <div>
          <h1>Settings</h1>
          <p>Manage delivery, account connections and optional integrations.</p>
        </div>
      </header>
      <section className="panel flex flex-wrap justify-between items-center gap-5 p-6">
        <div className="max-w-xl">
          <h2 className="font-semibold flex gap-2 items-center">
            <Settings2 size={17} />
            Workspace delivery
          </h2>
          <p className="mt-2 muted text-[13px]">
            {workspace.deliveryPaused
              ? "Paused for every mailbox."
              : demo
                ? "Simulation only. This workspace cannot send mail."
                : workers
                  ? "Workers are enabled. Campaigns and warmup still require explicit activation."
                  : "Delivery is off. Set WORKERS_ENABLED=true and restart the server when you’re ready."}
          </p>
        </div>
        <DeliverySwitch paused={workspace.deliveryPaused} />
      </section>
      <section className="panel divide-y divide-white/10">
        {(
          [
            [
              Mailbox,
              "Mailboxes",
              "/mailboxes",
              workspace._count.emailAccounts + " connected · Configure sending limits, domains and warmup",
            ],
            [
              Bot,
              "AI replies",
              "/settings/replies",
              workspace.replyGuyConfig?.enabled
                ? "Automatic replies enabled"
                : "Configure assisted drafts and optional automation",
            ],
            [ShieldCheck, "Blocklist", "/leads/blocked", "Exclude addresses from future sends"],
          ] as const
        ).map(([Icon, label, href, note]) => (
          <Link key={href} className="flex p-5 gap-4 items-center hover:bg-white/5" href={href}>
            <Icon size={20} className="shrink-0 text-violet-300" />
            <div>
              <h2 className="font-semibold">{label}</h2>
              <p className="muted text-[13px] mt-1">{note}</p>
            </div>
            <ArrowUpRight size={16} className="muted ml-auto shrink-0" />
          </Link>
        ))}
      </section>
      {(templates.length > 0 || groups.length > 0) && (
        <SenderRecovery templates={templates} groups={groups} />
      )}
      <section className="panel p-6">
        <h2 className="font-semibold">Installation</h2>
        <dl className="mt-3 text-[13px] divide-y divide-white/10">
          {[
            ["Database", demo ? "Disposable demo" : "PostgreSQL"],
            ["Background workers", workers && !demo ? "Enabled" : "Off"],
            ["Open and click tracking", process.env.TRACKING_ENABLED === "true" && !demo ? "Enabled" : "Off"],
            [
              "Campaign opt-out",
              demo
                ? "Simulation"
                : process.env.NEXTAUTH_URL?.startsWith("https://")
                  ? "One-click link and replies"
                  : "Reply-based · HTTPS required for links",
            ],
            [
              "Google OAuth",
              process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && !demo
                ? "Configured"
                : "Off",
            ],
            ["Daily limit reset", "00:00 UTC"],
          ].map(([label, value]) => (
            <div key={label} className="py-3 flex flex-wrap justify-between gap-2">
              <dt className="muted">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
