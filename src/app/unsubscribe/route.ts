import { optOutRecipient } from "@/lib/opt-out";
import { optOut } from "@/lib/suppression";
import { prisma } from "@/lib/prisma";

function page(title: string, text: string, status = 200, confirm = false) {
  const form = confirm
    ? `<form method="post">
    <button name="List-Unsubscribe" value="One-Click">Unsubscribe</button>
  </form>`
    : "";
  return new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body{margin:0;color:#202341;background:#f7f8fc;font:16px/1.6 system-ui,sans-serif}
main{max-width:26rem;margin:12vh auto;padding:2rem;border-radius:1rem;border:1px solid #dfe1ef;background:white}
h1{font-size:1.5rem;margin:0}p{color:#54576d}button{cursor:pointer;background:#6142df;border:0;color:white;border-radius:.5rem;padding:.65rem 1rem;font:inherit;font-weight:600}
</style></head><body><main><h1>${title}</h1><p>${text}</p>${form}</main></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      },
    },
  );
}

const invalid = () =>
  page("This link is invalid", "Reply to the original message with “unsubscribe” to opt out.", 400);

// Mail scanners and browser prefetch can visit a GET link. Only POST changes state.
export function GET(request: Request) {
  if (!optOutRecipient(request)) return invalid();
  return page(
    "Stop receiving emails?",
    "Unsubscribe from all campaigns sent through this workspace.",
    200,
    true,
  );
}

async function validCommand(request: Request) {
  const type = request.headers.get("content-type") ?? "";
  if (!/^(multipart\/form-data|application\/x-www-form-urlencoded)(;|$)/i.test(type)) return false;
  const reader = request.body?.getReader();
  if (!reader) return false;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return false;
      }
      chunks.push(value);
    }
    const data = await new Response(Buffer.concat(chunks), { headers: { "content-type": type } }).formData();
    return data.get("List-Unsubscribe") === "One-Click";
  } catch {
    return false;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  const recipient = optOutRecipient(request);
  if (!recipient || !(await validCommand(request))) return invalid();
  try {
    await prisma.$transaction((tx) => optOut(tx, recipient.workspaceId, [recipient.email]));
    return page("You’re unsubscribed", "This workspace has stopped future campaigns to your address.");
  } catch {
    return page(
      "Please try again",
      "We couldn’t save your preference. Try again or reply “unsubscribe” to the original message.",
      503,
    );
  }
}
