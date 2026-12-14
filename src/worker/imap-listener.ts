import { optOut } from "../lib/suppression";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Prisma, type EmailAccount } from "@prisma/client";
import type { FetchMessageObject, ImapFlow } from "imapflow";
import { MailParser, simpleParser, type ParsedMail } from "mailparser";
import { observeCheck } from "./warmup";
import { withImap } from "../lib/email-engine";
import { mailboxAccessToken } from "../lib/google-mail";
import { prisma } from "../lib/prisma";
import { isAutomatedSender, processIncomingEmailReply } from "../lib/reply-guy";

type Folder = "inbox" | "sent";
type Cursor = { path: string; validity: string; uid: number };
type Cursors = Partial<Record<Folder, Cursor>>;
type Contact = { id: string; campaignId: string; firstAttempt: Date; firstSent: Date | null; email: string };

function normalize(address: string) {
  const email = address.trim().toLowerCase();
  const [local, domain] = email.split("@");
  if (domain === "gmail.com" || domain === "googlemail.com") return local.replaceAll(".", "") + "@gmail.com";
  return email;
}

// Use one database snapshot for reservations and confirmed sends. A message
// acknowledged during sync must not disappear between separate queries.
async function contactsFor(account: EmailAccount) {
  const rows = await prisma.$queryRaw<Contact[]>`
    SELECT l.id, l."campaignId", l.email, min(e."sentAt") AS "firstAttempt",
      min(e."sentAt") FILTER (WHERE e.type='SENT') AS "firstSent"
    FROM "EmailLog" e JOIN "Lead" l ON e."leadId"=l.id
      JOIN "Campaign" c ON c.id=l."campaignId"
    WHERE e."emailAccountId"=${account.id} AND c."workspaceId"=${account.workspaceId}
      AND (e.type='SENT' OR (e.type IN ('PENDING','FAILED')
        AND e."campaignId"=c.id AND e."messageId" IS NOT NULL AND e."deliveryKey" IS NOT NULL))
    GROUP BY l.id, l."campaignId", l.email`;
  const contacts = new Map<string, Contact[]>();
  for (const row of rows) {
    const address = normalize(row.email);
    const values = contacts.get(address) ?? [];
    values.push(row);
    contacts.set(address, values);
  }
  return contacts;
}

// IMAP INTERNALDATE is only precise to a second.
function precedes(earlier: Date | null, later: Date) {
  return !!earlier && Math.floor(earlier.getTime() / 1000) <= Math.floor(later.getTime() / 1000);
}

async function identifyThread(accountId: string, contacts: Contact[], parsed: ParsedMail, sentAt: Date) {
  const references = [parsed.inReplyTo, ...[parsed.references ?? []].flat().reverse()].filter(
    (id): id is string => !!id,
  );
  if (!references.length) {
    // A held attempt or a shared address alone cannot identify a conversation.
    if (contacts.length === 1 && precedes(contacts[0].firstSent, sentAt))
      return { contact: contacts[0], threadId: undefined, held: false };
    return;
  }
  const parents = await prisma.emailLog.findMany({
    where: {
      emailAccountId: accountId,
      type: { in: ["SENT", "REPLIED", "MANUAL_SENT", "AI_REPLY", "PENDING", "FAILED"] },
      messageId: { in: references },
    },
    select: {
      leadId: true,
      campaignId: true,
      threadId: true,
      messageId: true,
      variantId: true,
      type: true,
      deliveryKey: true,
      sentAt: true,
    },
  });
  for (const id of references) {
    const matches = parents.filter((log) => log.messageId === id);
    if (!matches.length) continue;
    if (matches.length !== 1) return;
    const parent = matches[0];
    const contact = contacts.find((lead) => lead.id === parent.leadId);
    if (!contact || (parent.campaignId && parent.campaignId !== contact.campaignId)) return;
    const uncertain = parent.type === "PENDING" || parent.type === "FAILED";
    if (uncertain && (id !== parsed.inReplyTo || !parent.deliveryKey || !precedes(parent.sentAt, sentAt)))
      return;
    if (!precedes(contact.firstSent, sentAt) && id !== parsed.inReplyTo) return;
    return {
      contact,
      threadId: parent.threadId || id,
      variantId: parent.type === "SENT" ? parent.variantId : null,
      held: uncertain || !precedes(contact.firstSent, sentAt),
    };
  }
}

async function messageText(imap: ImapFlow, uid: number) {
  const { content } = await imap.download(String(uid), undefined, { uid: true });
  if (!content) throw new Error("IMAP message unavailable.");
  const parser = new MailParser({ skipTextToHtml: true, skipImageLinks: true });
  let text = "";
  parser.on("data", (part) => {
    if (part.type === "attachment") {
      part.content.once("error", (error: Error) => parser.destroy(error));
      part.content.once("end", () => part.release?.()).resume();
    } else {
      text = part.text || "";
    }
  });
  await pipeline(content, parser);
  return text.replaceAll("\0", "");
}

// Only a standalone command at the start of a reply counts. Never search the
// quoted history, signature, or footer for unsubscribe links and instructions.
export function explicitOptOut(subject: string, body: string) {
  return [subject, body.trimStart().split(/\r?\n/, 1)[0]].some((line) => {
    if (line.length > 128) return false;
    const command = line
      .trim()
      .toLowerCase()
      .replace(/^please[ ,]+/, "")
      .replace(/[.! ]+$/, "")
      .replace(/[ ,.!]+(?:please|thanks|thank you)$/, "");
    return (
      /^(unsubscribe( me)?|opt[ -]?out|stop|remove me)$/.test(command) ||
      /^(remove me from|take me off) (your|the|this) (mailing |email )?list$/.test(command) ||
      /^stop (emailing|contacting) me$/.test(command) ||
      /^(do not|don['’]t) (email|contact) me( again| anymore)?$/.test(command)
    );
  });
}

async function importMessage(
  imap: ImapFlow,
  account: EmailAccount,
  folder: Folder,
  cursor: Cursor,
  row: FetchMessageObject,
  contacts: Map<string, Contact[]>,
  backfill: boolean,
) {
  if (!row.headers) throw new Error("IMAP headers unavailable.");
  const parsed = await simpleParser(row.headers);
  const incoming = folder === "inbox";
  const from = parsed.from?.value ?? [];
  const to = [parsed.to ?? []].flat().flatMap((entry) => entry.value);
  if (from.length !== 1 || !from[0].address) return;
  const senderEmail = from[0].address.trim().toLowerCase();
  const ownAddress = normalize(account.email);
  const fromSelf = normalize(senderEmail) === ownAddress;
  if (incoming ? fromSelf : !fromSelf) return;
  if (!incoming && (to.length !== 1 || !to[0].address)) return;
  if (
    parsed.messageId?.startsWith("<oce-check-") &&
    (await observeCheck(
      account,
      incoming,
      senderEmail,
      to.length === 1 ? to[0].address?.trim().toLowerCase() : undefined,
      parsed.messageId,
    ))
  )
    return;
  const target = normalize(incoming ? senderEmail : to[0].address!);
  const sentAt = row.internalDate ? new Date(row.internalDate) : (parsed.date ?? new Date());
  const options = (contacts.get(target) ?? []).filter((c) => precedes(c.firstAttempt, sentAt));
  if (!options.length) return;
  const confirmed = options.filter((c) => precedes(c.firstSent, sentAt));
  if (!confirmed.length && !parsed.inReplyTo) return;
  const match = await identifyThread(account.id, options, parsed, sentAt);
  if (!match && !confirmed.length) return;

  const messageId = parsed.messageId?.match(/^<[^<>\s]+@[^<>\s]+>$/)?.[0] ?? null;
  const importKey = createHash("sha256")
    .update(JSON.stringify([account.id, messageId || [cursor.path, cursor.validity, row.uid]]))
    .digest("hex");
  const existing = await prisma.emailLog.findFirst({
    where: { emailAccountId: account.id, OR: [{ importKey }, ...(messageId ? [{ messageId }] : [])] },
    select: { id: true, type: true, importKey: true, sentAt: true },
  });
  // Outlook can request no auto-response on human-written mail. Honor that
  // for automation, while still accepting an explicit opt-out from the sender.
  const headers = new Map(parsed.headers);
  headers.delete("x-auto-response-suppress");
  const human = incoming && !isAutomatedSender(senderEmail, headers);
  const replyCandidate = (log: { id: string; sentAt: Date }) => {
    if (
      !match ||
      match.held ||
      !human ||
      !messageId ||
      (backfill && log.sentAt.getTime() < Date.now() - 120_000)
    )
      return;
    return { incomingLogId: log.id, senderEmail, headers: parsed.headers };
  };
  if (existing) {
    // A crash or Redis outage can interrupt a pass after the DB commit.
    // Replay only this import's own job. The queue uses a stable log-based ID.
    if (existing.type === "REPLIED" && existing.importKey === importKey) return replyCandidate(existing);
    return;
  }

  if (!match && !human) return;
  const bodySnippet = await messageText(imap, row.uid);
  const unsubscribe = human && explicitOptOut(parsed.subject || "", bodySnippet);
  const addresses = [
    ...new Set([
      senderEmail,
      ...(match ? [match.contact.email.trim().toLowerCase()] : []),
      ...confirmed.map((lead) => lead.email.trim().toLowerCase()),
    ]),
  ];
  if (!match) {
    // The address has requested suppression even if no single campaign can
    // take credit for the reply. Do not invent a thread for it.
    if (unsubscribe) await prisma.$transaction((tx) => optOut(tx, account.workspaceId, addresses));
    return;
  }
  const { contact, threadId, variantId } = match;
  const created = await prisma
    .$transaction(async (tx) => {
      const log = await tx.emailLog.create({
        data: {
          leadId: contact.id,
          campaignId: contact.campaignId,
          emailAccountId: account.id,
          type: !incoming ? "MANUAL_SENT" : human ? "REPLIED" : "AUTOMATED",
          variantId: human ? variantId : null,
          messageId,
          importKey,
          threadId: threadId || row.threadId || messageId,
          subject: parsed.subject?.replaceAll("\0", "") || "No Subject",
          bodySnippet,
          sentAt,
        },
        select: { id: true, sentAt: true },
      });
      if (unsubscribe) {
        await optOut(tx, account.workspaceId, addresses);
      } else if (incoming && !human) {
        // Stop the sequence conservatively without treating a vacation notice
        // as engagement or reopening a conversation a person already resolved.
        await tx.lead.updateMany({
          where: { id: contact.id, status: { in: ["PENDING", "CONTACTED"] } },
          data: { status: "AUTOMATED", nextScheduledAt: null },
        });
      } else if (incoming) {
        await tx.lead.updateMany({
          where: { id: contact.id, status: { notIn: ["UNSUBSCRIBED", "BOUNCED"] } },
          data: { status: "REPLIED", nextScheduledAt: null, remindAt: null },
        });
      }
      return log;
    })
    .catch((error) => {
      // Another process can win the unique import key after the lookup above.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return;
      throw error;
    });

  if (created && !unsubscribe) return replyCandidate(created);
}

async function syncAccount(account: EmailAccount) {
  const accessToken = await mailboxAccessToken(account);
  await withImap({ ...account, accessToken }, async (imap) => {
    const cursors = (account.imapCursor ?? {}) as Cursors;
    let contacts: Map<string, Contact[]> | undefined;
    let sentComplete = true;

    async function syncFolder(folder: Folder, path: string) {
      const box = await imap.mailboxOpen(path, { readOnly: true });
      const validity = box.uidValidity.toString();
      const previous = cursors[folder];
      const start = previous?.path === path && previous.validity === validity ? previous.uid + 1 : null;
      // Snapshot UIDNEXT before searching so arrivals during a scan wait for
      // the next pass. IMAP reversed ranges include the last message.
      const end = box.uidNext ? box.uidNext - 1 : null;
      if (start !== null && end !== null && start > end) return;
      const ids = box.exists
        ? await imap.search(
            start === null
              ? { since: new Date(Date.now() - 7 * 86_400_000) }
              : { uid: start + ":" + (end ?? "*") },
            { uid: true },
          )
        : [];
      if (!Array.isArray(ids)) throw new Error("IMAP search failed.");
      const uids = ids.filter((uid) => (end === null || uid <= end) && uid >= (start ?? 1));
      const cursor = {
        path,
        validity,
        uid: end ?? uids.reduce((max, uid) => Math.max(max, uid), (start ?? 1) - 1),
      };
      let incomplete = !sentComplete;
      const replies = new Map<string, Parameters<typeof processIncomingEmailReply>[0]>();
      for (let offset = 0; offset < uids.length; offset += 50) {
        contacts ??= await contactsFor(account);
        const batch = uids.slice(offset, offset + 50);
        const messages = await imap.fetchAll(
          batch,
          { headers: true, internalDate: true, threadId: true },
          { uid: true },
        );
        if (messages.length !== batch.length) incomplete = true;
        for (const row of messages) {
          try {
            const reply = await importMessage(imap, account, folder, cursor, row, contacts, start === null);
            if (reply) replies.set(reply.incomingLogId, reply);
          } catch (error) {
            if (!imap.usable) throw error;
            incomplete = true;
          }
        }
      }
      if (incomplete) throw new Error("Incomplete IMAP response.");
      // Evaluate automation only after persisting later replies and opt-outs.
      for (const reply of replies.values()) await processIncomingEmailReply(reply);

      // Commit only a completed folder. A retry after failure safely skips
      // messages already persisted without altering any flags on the server.
      cursors[folder] = cursor;
      await prisma.emailAccount.update({
        where: { id: account.id },
        data: { imapCursor: cursors },
        select: { id: true },
      });
    }

    // Import manual replies first so they suppress automation on older mail.
    try {
      const sent = (await imap.list()).find((box) => box.specialUse === "\\Sent");
      if (sent) await syncFolder("sent", sent.path);
    } catch (error) {
      if (!imap.usable) throw error;
      sentComplete = false;
    }
    await syncFolder("inbox", "INBOX");
    if (!sentComplete) throw new Error("Sent folder unavailable.");
  });
}

// All mailboxes have been checked when this error is raised. Failed
// accounts are already held in the database, so healthy ones may continue.
export class MailboxSyncError extends Error {}

async function syncAccounts() {
  const accounts = await prisma.emailAccount.findMany({ where: { disconnectedAt: null } });
  let failed = 0;
  for (const account of accounts) {
    try {
      await syncAccount(account);
      await prisma.emailAccount.updateMany({
        where: { id: account.id },
        data: { lastSyncAt: new Date(), syncFailedAt: null },
      });
    } catch {
      await prisma.emailAccount.updateMany({ where: { id: account.id }, data: { syncFailedAt: new Date() } });
      failed++;
      console.error("[Unibox] Sync failed for mailbox", account.id);
    }
  }
  if (failed)
    throw new MailboxSyncError(failed + " mailbox sync(s) failed. Check the connections in Mailboxes.");
}

let activeSync: Promise<void> | undefined;

export function syncUnibox() {
  activeSync ??= syncAccounts().finally(() => {
    activeSync = undefined;
  });
  return activeSync;
}
