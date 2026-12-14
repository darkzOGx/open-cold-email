import { Unibox } from "@/components/Unibox";
import { getTemplates } from "@/actions";
import { getInboxPage } from "@/actions/inbox";
import { readInboxFilters } from "@/lib/outcomes";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function UniboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const requested = params.lead || params.leadId;
  const lead = typeof requested === "string" ? requested : undefined;
  const filters = readInboxFilters(params);
  const [initial, templates, campaigns, mailboxes] = await Promise.all([
    getInboxPage({ ...filters, tab: params.view === "due" ? "Due" : "All" }),
    getTemplates(),
    prisma.campaign.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.emailAccount.findMany({ select: { id: true, email: true }, orderBy: { email: "asc" } }),
  ]);
  const linked =
    lead && !initial.threads.some((t) => t.id === lead)
      ? (await getInboxPage({ lead })).threads[0]
      : undefined;
  return (
    <Unibox
      key={JSON.stringify(filters)}
      initialFilters={filters}
      initial={initial}
      linked={linked}
      templates={templates}
      options={{ campaigns, mailboxes }}
    />
  );
}
