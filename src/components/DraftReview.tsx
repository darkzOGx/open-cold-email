"use client";

import Link from "next/link";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { Modal } from "./Modal";
import { useWorkspace } from "./LayoutWrapper";
import { suggestReply, type InboxThread } from "@/actions/inbox";

export function DraftReview({
  thread,
  append,
  hasContent,
}: {
  thread: InboxThread;
  append: (html: string) => void;
  hasContent: boolean;
}) {
  const { demo } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");

  async function generate() {
    if (pending) return;
    setError("");
    setPending(true);
    try {
      const result = await suggestReply(thread.id, thread.incomingId);
      setDraft(result.draft || "");
      setError(result.error || "");
    } catch {
      setError("Can’t generate a draft. Please try again.");
    } finally {
      setPending(false);
    }
  }

  function insert() {
    // Model text is plain text. Preserve newlines without interpreting markup.
    const html = draft
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .split(/\n{2,}/)
      .map((p) => "<p>" + p.replaceAll("\n", "<br>") + "</p>")
      .join("");
    append(html);
    setOpen(false);
  }

  return (
    <>
      <button
        className="btn text-violet-300 max-sm:!px-2"
        type="button"
        title="AI draft"
        aria-label="AI draft"
        onClick={() => {
          setOpen(true);
          setDraft("");
          setError("");
        }}
      >
        <Sparkles size={15} />
        <span className="hidden sm:inline">AI draft</span>
      </button>
      {open && (
        <Modal title="Review a suggested reply" onClose={() => setOpen(false)}>
          <p className="muted text-sm leading-relaxed">
            {demo
              ? "This example is generated locally from demo data."
              : "Generate sends the latest reply’s subject, up to 12,000 characters of its text and your saved instructions to Anthropic. Provider charges may apply."}{" "}
            Check the details before sending. This step only creates a draft.
          </p>
          {draft && (
            <p className="my-4 p-4 rounded-xl bg-[var(--subtle)] text-sm leading-relaxed max-h-[38dvh] overflow-auto whitespace-pre-wrap break-words">
              {draft}
            </p>
          )}
          {error && (
            <p role="alert" className="mt-4 text-rose-300 text-sm">
              {error}
            </p>
          )}
          <footer className="mt-5 flex items-center flex-wrap gap-2">
            {!demo && (
              <Link href="/settings/replies" className="text-violet-300 text-sm mr-auto">
                AI settings
              </Link>
            )}
            <button
              type="button"
              className={"btn " + (draft ? "" : "primary ml-auto")}
              onClick={generate}
              disabled={pending}
            >
              <Sparkles size={15} />
              {pending ? "Generating…" : draft ? "Try again" : "Generate draft"}
            </button>
            {draft && (
              <button type="button" className="btn primary" onClick={insert} disabled={pending}>
                {hasContent ? "Append to draft" : "Use draft"}
              </button>
            )}
          </footer>
        </Modal>
      )}
    </>
  );
}
