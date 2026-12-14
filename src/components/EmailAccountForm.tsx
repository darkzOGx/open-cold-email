"use client";

import { useState, type FormEvent } from "react";
import { AlertTriangle, Inbox, Mail, Plus, Send } from "lucide-react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import { addEmailAccount } from "@/actions";
import { useWorkspace } from "@/components/LayoutWrapper";
import { Modal } from "@/components/Modal";

const PROVIDERS = {
  GMAIL: {
    name: "Gmail / Workspace",
    smtp: "smtp.gmail.com",
    imap: "imap.gmail.com",
    domains: ["gmail.com", "googlemail.com"],
  },
  OUTLOOK: {
    name: "Outlook / Office 365",
    smtp: "smtp.office365.com",
    imap: "outlook.office365.com",
    domains: ["outlook.com", "hotmail.com", "live.com"],
  },
  YAHOO: {
    name: "Yahoo Mail",
    smtp: "smtp.mail.yahoo.com",
    imap: "imap.mail.yahoo.com",
    domains: ["yahoo.com"],
  },
  ZOHO: { name: "Zoho Mail", smtp: "smtp.zoho.com", imap: "imap.zoho.com", domains: ["zoho.com"] },
  ICLOUD: {
    name: "iCloud Mail",
    smtp: "smtp.mail.me.com",
    imap: "imap.mail.me.com",
    domains: ["icloud.com", "me.com"],
  },
};

export function EmailAccountForm({ googleEnabled }: { googleEnabled: boolean }) {
  const { demo } = useWorkspace();
  const [open, show] = useState(false);
  return (
    <>
      <button
        className="btn primary"
        disabled={demo}
        title={demo ? "Connections are off in the demo" : undefined}
        onClick={() => show(true)}
      >
        <Plus size={16} /> Add mailbox
      </button>
      {open && <AddMailbox googleEnabled={googleEnabled} close={() => show(false)} />}
    </>
  );
}

function AddMailbox({ googleEnabled, close }: { googleEnabled: boolean; close: () => void }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [manualProvider, setManualProvider] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const domain = email.trim().toLowerCase().split("@")[1];
  const provider =
    manualProvider || Object.entries(PROVIDERS).find(([, p]) => p.domains.includes(domain))?.[0] || "SMTP";
  const preset = PROVIDERS[provider as keyof typeof PROVIDERS];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const result = await addEmailAccount(form);
      if ("error" in result && typeof result.error === "string") {
        setError(result.error);
        return;
      }
      close();
      router.refresh();
    } catch {
      setError("Couldn’t save this mailbox. Check your account details and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Add mailbox" onClose={() => !busy && close()} className="!max-w-2xl">
      <form onSubmit={submit} className="space-y-5 text-[13px] [&_.field]:mt-1.5 [&_.field]:w-full">
        {googleEnabled && (
          <button
            type="button"
            disabled={busy}
            className="btn w-full"
            onClick={async () => {
              setError("");
              setBusy(true);
              try {
                await signIn("google", { callbackUrl: "/mailboxes" });
              } catch {
                setError("Couldn’t open Google sign-in. Try again.");
              } finally {
                setBusy(false);
              }
            }}
          >
            <Mail size={16} /> Connect or reconnect with Google
          </button>
        )}
        <p className="muted">We’ll check SMTP and IMAP without sending mail or marking messages as read.</p>
        <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
          <label>
            Display name
            <input name="name" placeholder="Alex Morgan" className="field" required />
          </label>
          <label>
            Email address
            <input
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="alex@example.com"
              className="field"
              required
            />
          </label>
          <label className="sm:col-span-2">
            Provider
            <select
              className="field"
              name="provider"
              value={provider}
              onChange={(event) => setManualProvider(event.target.value)}
            >
              <option value="SMTP">Custom SMTP and IMAP</option>
              {Object.entries(PROVIDERS).map(([key, p]) => (
                <option key={key} value={key}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          {(["smtp", "imap"] as const).map((protocol) => (
            <div key={protocol} className="space-y-3 border-t border-white/10 pt-4">
              <h3 className="flex items-center gap-2 font-semibold">
                {protocol === "smtp" ? (
                  <>
                    <Send size={15} /> Outgoing · SMTP
                  </>
                ) : (
                  <>
                    <Inbox size={15} /> Incoming · IMAP
                  </>
                )}
              </h3>
              <div className="grid grid-cols-[minmax(0,1fr)_76px] gap-2" key={provider}>
                <label>
                  Host
                  <input
                    className="field"
                    required
                    name={protocol + "Host"}
                    defaultValue={preset?.[protocol]}
                    placeholder={protocol + ".example.com"}
                  />
                </label>
                <label>
                  Port
                  <input
                    className="field"
                    required
                    name={protocol + "Port"}
                    type="number"
                    min={1}
                    max={65535}
                    defaultValue={protocol === "smtp" ? 587 : 993}
                  />
                </label>
              </div>
              <label className="block">
                Username
                <input
                  className="field"
                  required
                  name={protocol + "User"}
                  defaultValue={email}
                  placeholder="alex@example.com"
                  key={email}
                />
              </label>
              <label className="block">
                App password
                <input
                  className="field"
                  required
                  type="password"
                  name={protocol + "Pass"}
                  autoComplete="new-password"
                />
              </label>
            </div>
          ))}
        </fieldset>
        {error && (
          <p role="alert" className="flex gap-2 text-rose-300">
            <AlertTriangle size={16} /> {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Connecting…" : "Save mailbox"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
