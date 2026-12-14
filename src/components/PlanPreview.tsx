"use client";

import { Eye, Pencil } from "lucide-react";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { previewLead, savePersonalization } from "@/actions/plan";
import { fillCopy } from "@/lib/spintax";
import { Modal } from "./Modal";

type Preview = NonNullable<Awaited<ReturnType<typeof previewLead>>>;

function Personalization({
  data,
  id,
  campaignId,
  close,
}: {
  data: Preview;
  id: string;
  campaignId: string;
  close: () => void;
}) {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const [fields, setFields] = useState(data.fields);
  const [editing, setEditing] = useState(false);
  const [saving, begin] = useTransition();
  const [failed, setFailed] = useState(false);
  const step = data.steps[index];
  const missing = (s: Preview["steps"][number]) => s.required.filter((k) => !fields[k]?.trim());
  const gaps = missing(step);
  const changes = Object.fromEntries(
    data.keys.filter((k) => fields[k] !== data.fields[k]).map((k) => [k, fields[k]]),
  );
  const dirty = Object.keys(changes).length > 0;
  function save() {
    if (!data.editable || !dirty || saving) return;
    begin(async () => {
      setFailed(false);
      try {
        await savePersonalization(campaignId, id, data.revision, changes);
        close();
        router.refresh();
      } catch {
        setFailed(true);
      }
    });
  }
  return (
    <div className="space-y-4 text-sm break-words">
      <header className="flex items-center flex-wrap justify-between gap-3">
        <strong className="font-medium break-all">{data.email}</strong>
        {data.editable && data.keys.length > 0 && !editing && (
          <button className="btn" onClick={() => setEditing(true)}>
            <Pencil size={14} />
            Edit fields
          </button>
        )}
      </header>
      <nav aria-label="Remaining steps" className="plan-tabs">
        {data.steps.map((s, i) => (
          <button
            key={s.step}
            className="btn"
            aria-label={"Preview step " + s.step}
            aria-pressed={index === i}
            onClick={() => setIndex(i)}
          >
            Step {s.step}
            {missing(s).length > 0 && (
              <span className="warm-ink" title="Missing fields" aria-label="Missing fields">
                ●
              </span>
            )}
          </button>
        ))}
      </nav>
      {editing && (
        <fieldset className="grid gap-3 sm:grid-cols-2" disabled={saving}>
          <legend className="mb-3 muted text-xs">
            Changes update the preview until you save this contact.
          </legend>
          {data.keys.map((k) => (
            <label key={k} className="font-medium text-xs block">
              {k}
              <input
                className="field mt-1.5 w-full"
                maxLength={2048}
                value={fields[k]}
                name={k}
                onChange={(e) => setFields({ ...fields, [k]: e.target.value })}
              />
            </label>
          ))}
        </fieldset>
      )}
      {gaps.length > 0 && (
        <p className="review-alert" role="status">
          Step {step.step} needs {gaps.join(", ")}.
          {!data.editable && " Pause this campaign before editing contact fields."}
        </p>
      )}
      {step.versions.map((v, i) => {
        const copy = fillCopy(v, fields);
        return (
          <article className="p-4 bg-[var(--subtle)] rounded-xl" key={i}>
            {v.name && (
              <div className="text-violet-300 mb-2 text-xs font-medium">
                Variant {v.name} · {v.weight}%
              </div>
            )}
            <h3 className="font-semibold">{v.replySubject || copy.subject || "No subject"}</h3>
            <div className="mt-3 whitespace-pre-wrap leading-relaxed">{copy.body || "No message"}</div>
          </article>
        );
      })}
      <p className="muted text-xs leading-relaxed">
        Plain-text preview with the first spintax choice. The unsubscribe footer and optional tracking are
        added at send time.
      </p>
      {failed && (
        <p role="alert" className="text-rose-300">
          Couldn’t save these changes. Refresh the plan and check the campaign status.
        </p>
      )}
      {editing && (
        <footer className="flex flex-wrap gap-2 justify-end">
          <button
            className="btn"
            disabled={saving}
            onClick={() => {
              setFields(data.fields);
              setEditing(false);
              setFailed(false);
            }}
          >
            Cancel
          </button>
          <button className="btn primary" disabled={saving || !dirty} onClick={save}>
            {saving ? "Saving…" : "Save contact"}
          </button>
        </footer>
      )}
    </div>
  );
}

export function PlanPreview({ id, email, campaignId }: { id: string; email: string; campaignId: string }) {
  const [open, setOpen] = useState(false);
  const [pending, begin] = useTransition();
  const [preview, setPreview] = useState<Preview | null>();
  const close = () => setOpen(false);
  return (
    <>
      <button
        className="btn"
        aria-label={"Preview for " + email}
        disabled={pending}
        onClick={() => {
          setOpen(true);
          begin(async () => {
            setPreview(await previewLead(campaignId, id).catch(() => null));
          });
        }}
      >
        <Eye size={15} />
        Preview
      </button>
      {open && (
        <Modal title="Message preview" onClose={close} className="!max-w-xl">
          {pending ? (
            <p className="muted">Preparing preview…</p>
          ) : !preview ? (
            <p role="alert">This step is unavailable. Refresh the delivery plan.</p>
          ) : (
            <Personalization data={preview} id={id} campaignId={campaignId} close={close} />
          )}
        </Modal>
      )}
    </>
  );
}
