import { Unibox } from "@/components/Unibox";
import { getTemplates } from "@/actions";
import { getInboxPage } from "@/actions/inbox";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function UniboxPage({
  searchParams,
}: {
  searchParams: Promise<{ lead?: string; leadId?: string }>;
}) {
  const params = await searchParams;
  const lead = params.lead || params.leadId;
  const [initial, templates, campaigns, mailboxes] = await Promise.all([
    getInboxPage(),
    getTemplates(),
    prisma.campaign.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.emailAccount.findMany({ select: { id: true, email: true }, orderBy: { email: "asc" } }),
  ]);
  const linked =
    lead && !initial.threads.some((t) => t.id === lead)
      ? (await getInboxPage({ lead })).threads[0]
      : undefined;
  return (
    <Unibox initial={initial} linked={linked} templates={templates} options={{ campaigns, mailboxes }} />
  );
}
