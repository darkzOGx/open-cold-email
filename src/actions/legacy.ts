"use server";

import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { validEmail } from "@/components/lead-csv";
import { defaultSchedule } from "@/app/campaigns/model";
import { excludedEmails } from "@/lib/suppression";
import { lockDelivery } from "@/lib/mailboxes";

// A recovery creates one reviewable draft per selection. Legacy tables are
// never modified. Only a previously unattempted address can be copied.
export async function recoverSenderDraft(templateId: string, groupId: string) {
  if (!templateId && !groupId) throw new Error("Choose a template or a group.");
  const { id: workspaceId } = await prisma.workspace.findFirstOrThrow({ select: { id: true } });
  const id =
    "sender-" +
    createHash("sha256")
      .update(JSON.stringify([workspaceId, templateId, groupId]))
      .digest("hex");
  return prisma.$transaction(
    async (tx) => {
      await lockDelivery(tx, workspaceId);
      const prior = await tx.campaign.findUnique({
        where: { id, workspaceId },
        select: { _count: { select: { leads: true } } },
      });
      const group = groupId
        ? await tx.senderLeadGroup.findUnique({
            where: { id: groupId, workspaceId },
            select: { name: true, _count: { select: { leads: true } } },
          })
        : null;
      const template = templateId
        ? await tx.senderTemplate.findUnique({ where: { id: templateId, workspaceId } })
        : null;
      if ((templateId && !template) || (groupId && !group)) throw new Error("Selection unavailable.");
      const total = group?._count.leads ?? 0;
      if (prior)
        return {
          id,
          added: prior._count.leads,
          excluded: Math.max(0, total - prior._count.leads),
          existing: true,
        };

      const normalize = (text = "") => text.replaceAll("{{company}}", "{{companyName}}");
      await tx.campaign.create({
        data: {
          id,
          workspaceId,
          status: "DRAFT",
          schedule: defaultSchedule,
          name: [template?.name, group?.name].filter(Boolean).join(" · "),
          steps: {
            create: { order: 1, subject: normalize(template?.subject), body: normalize(template?.body) },
          },
        },
      });
      let added = 0,
        cursor = "";
      while (group) {
        const rows = await tx.senderLead.findMany({
          where: { groupId, id: { gt: cursor } },
          orderBy: { id: "asc" },
          take: 500,
          select: { id: true, email: true, firstName: true, lastName: true, company: true },
        });
        if (!rows.length) break;
        cursor = rows.at(-1)!.id;
        const recipients = rows
          .map((row) => ({
            campaignId: id,
            email: row.email.trim().toLowerCase(),
            firstName: row.firstName,
            lastName: row.lastName,
            companyName: row.company,
          }))
          .filter((row) => validEmail(row.email));
        const emails = recipients.map((row) => row.email);
        const excluded = await excludedEmails(tx, workspaceId, emails);
        const attempted = await tx.senderLog.findMany({
          where: {
            campaign: { workspaceId },
            status: { in: ["SENT", "FAILED", "IN_FLIGHT"] },
            email: { in: emails, mode: "insensitive" },
          },
          select: { email: true },
        });
        for (const row of attempted) excluded.add(row.email.trim().toLowerCase());
        const data = recipients.filter((row) => !excluded.has(row.email));
        if (data.length) added += (await tx.lead.createMany({ data, skipDuplicates: true })).count;
        if (rows.length < 500) break;
      }
      return { id, added, excluded: total - added, existing: false };
    },
    { timeout: 30_000 },
  );
}
