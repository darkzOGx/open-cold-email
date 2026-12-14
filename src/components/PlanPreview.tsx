"use client";

import { Download, Eye, Pencil } from "lucide-react";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { downloadSample, previewLead, savePersonalization } from "@/actions/plan";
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
  const [downloading, setDownloading] = useState<number | null>(null);
  const [sampleError, setSampleError] = useState("");
  const step = data.steps[index];
  const missing = (s: Preview["steps"][number]) => s.required.filter((k) => !fields[k]?.trim());
  const gaps = missing(step);
  const changes = Object.fromEntries(
    data.keys.filter((k) => fields[k] !== data.fields[k]).map((k) => [k, fields[k]]),
  );
  const dirty = Object.keys(changes).length > 0;
  async function sample(version: number) {
    if (dirty || saving || downloading !== null) return;
    setDownloading(version);
    setSampleError("");
    try {
      const bytes = await downloadSample(campaignId, id, data.revision, step.step, version);
      if (!bytes) {
        setSampleError(
          "Check the saved message, previous subject and required fields, then reopen the preview.",
        );
        return;
      }
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "message/rfc822" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      const suffix = step.versions.length > 1 ? "-version-" + (version + 1) : "";
      anchor.download = "sample-step-" + step.step + suffix + ".eml";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setSampleError("Couldn’t prepare the sample. Reopen the preview and try again.");
    } finally {
      setDownloading(null);
    }
  }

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
            onClick={() => {
              setSampleError("");
              setIndex(i);
            }}
            disabled={downloading !== null}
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
          <article
            className="grid grid-cols-1 gap-3 p-4 bg-[var(--subtle)] rounded-xl sm:grid-cols-[minmax(0,1fr)_auto]"
            key={i}
          >
            <div className="min-w-0">
              {v.name && (
                <div className="text-violet-300 mb-2 text-xs font-medium">
                  Variant {v.name} · {v.weight}%
                </div>
              )}
              <h3 className="font-semibold">{v.replySubject || copy.subject || "No subject"}</h3>
            </div>
            <div className="whitespace-pre-wrap leading-relaxed sm:col-span-full sm:row-start-2">
              {copy.body || "No message"}
            </div>
            {!editing && !gaps.length && copy.body && (v.replySubject || copy.subject) && (
              <button
                className="btn !text-xs place-self-start sm:col-start-2 sm:row-start-1"
                aria-label={"Download sample .eml" + (v.name ? " for variant " + v.name : "")}
                disabled={downloading !== null}
                onClick={() => sample(i)}
              >
                <Download size={14} />
                {downloading === i ? "Preparing…" : "Sample .eml"}
              </button>
            )}
          </article>
        );
      })}
      <p className="muted text-xs leading-relaxed">
        Samples use saved contact details and the first spintax choice. They include instructions for opting
        out by reply. Downloading a sample sends no email.
      </p>
      {sampleError && (
        <p className="text-rose-300" role="alert">
          {sampleError}
        </p>
      )}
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
