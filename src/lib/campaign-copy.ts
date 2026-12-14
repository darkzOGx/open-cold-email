import nodemailer from "nodemailer";
import { messageText, type Message } from "../app/campaigns/model";
import { escapeHtml } from "./delivery";
import { fieldValue, replaceSpintax, replaceVariables } from "./spintax";
import { campaignFooter } from "./opt-out";

// The worker and the sample use the same escaping, personalization and subject handling.
export function renderCampaignCopy(
  copy: Message,
  variables: Record<string, unknown>,
  options: { preview?: boolean; replySubject?: string } = {},
) {
  const escaped = Object.fromEntries(
    Object.keys(variables).map((k) => [k, escapeHtml(fieldValue(variables, k))]),
  );
  const subject =
    options.replySubject ??
    replaceVariables(replaceSpintax(copy.subject ?? "", options.preview), variables).replace(/[\r\n]+/g, " ");
  const body = replaceVariables(replaceSpintax(copy.body, options.preview), escaped);
  return { subject, body };
}

// Stream transport only serializes MIME in memory. No SMTP connection, mailbox
// lookup, real recipient header, tracking ID or signed unsubscribe link.
export async function sampleBytes({ subject, body }: { subject: string; body: string }) {
  const stream = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: "windows",
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  try {
    const { html, text } = campaignFooter(body, messageText(body));
    const result = await stream.sendMail({
      from: "Open Cold Email <sender@example.invalid>",
      to: "recipient@example.invalid",
      subject,
      html,
      text,
    });
    if (!Buffer.isBuffer(result.message)) throw new Error("No sample generated.");
    return new Uint8Array(result.message);
  } finally {
    stream.close();
  }
}
