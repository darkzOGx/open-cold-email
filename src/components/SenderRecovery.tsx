"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { recoverSenderDraft } from "@/actions/legacy";

type Choice = { id: string; name: string };
export function SenderRecovery({ templates, groups }: { templates: Choice[]; groups: Choice[] }) {
  const [pending, begin] = useTransition();
  const [draft, setDraft] = useState<Awaited<ReturnType<typeof recoverSenderDraft>>>();
  const [error, setError] = useState(false);
  return (
    <section className="panel p-6 space-y-4">
      <h2 className="font-semibold">Recover a darkzBOX Sender draft</h2>
      <p className="muted text-[13px] max-w-2xl">
        Copy a template or lead group into a one-step campaign. Suppressed, invalid and previously attempted
        Sender addresses are excluded. The original data stays intact. No senders are assigned.
      </p>
      <form
        className="flex gap-3 flex-wrap items-end"
        onChange={() => {
          setDraft(undefined);
          setError(false);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          begin(async () => {
            try {
              setDraft(
                await recoverSenderDraft(String(data.get("template") || ""), String(data.get("group") || "")),
              );
            } catch {
              setError(true);
            }
          });
        }}
      >
        {(
          [
            ["template", "Template", templates],
            ["group", "Lead group", groups],
          ] as const
        ).map(
          ([key, label, choices]) =>
            choices.length > 0 && (
              <label className="text-sm min-w-0" key={key}>
                {label}
                <select className="field w-full block mt-1" name={key} disabled={pending}>
                  <option value="">None</option>
                  {choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            ),
        )}
        <button className="btn" disabled={pending}>
          {pending ? "Preparing…" : "Prepare draft"}
        </button>
      </form>
      {error && (
        <p className="text-rose-300" role="alert">
          Select an available template or group and try again.
        </p>
      )}
      {draft && (
        <p role="status" className="text-sm">
          {draft.existing
            ? "Already recovered."
            : draft.added + " contacts added · " + draft.excluded + " excluded."}{" "}
          <Link className="text-violet-300 underline" href={"/campaigns/" + draft.id}>
            Review campaign
          </Link>
        </p>
      )}
    </section>
  );
}
