import { decryptField, encryptField, envelope } from "./secrets";
import { validEmail } from "../components/lead-csv";

const purpose = "Open Cold Email/opt-out/v1";

// An opaque address-bound link survives deletion of a campaign or its logs.
// The public route accepts no unsigned address, tenant ID or redirect target.
export function unsubscribeLink(workspace: string, to: string) {
  if (process.env.OCE_DEMO === "1" || !process.env.NEXTAUTH_URL) return;
  const origin = new URL(process.env.NEXTAUTH_URL);
  if (origin.protocol !== "https:" || origin.username || origin.password) return;
  const payload = JSON.stringify([workspace, to.trim().toLowerCase()]);
  const bytes = Buffer.from(encryptField(purpose, payload).slice(envelope.length), "base64");
  return origin.origin + "/unsubscribe?t=" + bytes.toString("base64url");
}

export function optOutRecipient(request: Request) {
  const token = new URL(request.url).searchParams.get("t");
  if (!token || !/^[\w-]{40,900}$/.test(token)) return;
  try {
    const bytes = Buffer.from(token, "base64url");
    if (bytes.toString("base64url") !== token) return;
    const [workspaceId, email] = JSON.parse(decryptField(purpose, envelope + bytes.toString("base64")));
    if (typeof workspaceId === "string" && typeof email === "string" && validEmail(email))
      return { workspaceId, email };
  } catch {
    // One generic error for all invalid links, including retired keys.
  }
}

export function campaignFooter(html: string, text: string, unsubscribe?: string) {
  const note = unsubscribe
    ? '<a href="' + unsubscribe + '">Unsubscribe</a>'
    : "To unsubscribe, reply “unsubscribe”.";
  const footer = '<p style="margin-top:24px;font-size:14px">' + note + "</p>";
  return {
    unsubscribe,
    html: /<\/body>/i.test(html) ? html.replace(/<\/body>/i, footer + "</body>") : html + footer,
    text: text + "\n\n" + (unsubscribe ? "Unsubscribe • " + unsubscribe : note),
  };
}
