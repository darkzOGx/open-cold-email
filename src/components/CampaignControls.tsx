"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/Modal";
import { Pause, Play, Trash2 } from "lucide-react";
import { deleteCampaign, toggleCampaignStatus } from "@/actions";
import { useWorkspace } from "@/components/LayoutWrapper";
import { cn } from "@/lib/utils";
import { getLaunchPlan } from "@/actions/mailboxes";
import { LaunchReview, type LaunchPlan } from "./LaunchReview";

export function CampaignStatus({ status }: { status: string }) {
  const color =
    status === "ACTIVE"
      ? "bg-emerald-400/10 text-emerald-300"
      : status === "PAUSED"
        ? "bg-amber-400/10 text-amber-300"
        : status === "COMPLETED"
          ? "bg-violet-400/10 text-violet-300"
          : "bg-white/[0.06] text-zinc-300";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium capitalize",
        color,
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {status.toLowerCase()}
    </span>
  );
}

type Campaign = { id: string; name: string; status: string };

export function CampaignAction({
  campaign,
  remove,
  compact,
  disabled,
}: {
  campaign: Campaign;
  remove?: boolean;
  compact?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<LaunchPlan>();
  const [selected, select] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const { demo, workers } = useWorkspace();
  const pause = campaign.status === "ACTIVE";
  const action = remove ? "Delete" : pause ? "Pause" : campaign.status === "DRAFT" ? "Start" : "Resume";
  const Icon = remove ? Trash2 : pause ? Pause : Play;
  const label = action + " campaign";
  const offline = !demo && !workers && !remove && !pause;
  const launching = !remove && !pause;
  const blocked =
    launching &&
    (!plan ||
      plan.deliveryPaused ||
      !selected.length ||
      !!plan.invalid ||
      !!plan.thread ||
      !!plan.missing ||
      !!plan.overlap ||
      plan.required.some((id) => !selected.includes(id)) ||
      !plan.eligible);
  const detail = remove
    ? "This permanently deletes the campaign, its leads and its email history."
    : offline
      ? "Background workers are disabled. Set WORKERS_ENABLED=true and restart the server before launching."
      : demo
        ? "This changes the campaign status in the demo. No emails will be sent."
        : pause
          ? "New sends will stop. A message already in progress may still go out."
          : "Eligible leads will enter the sending queue. Messages may go out as soon as the sending window opens.";

  function confirm() {
    setError("");
    start(async () => {
      try {
        if (remove) await deleteCampaign(campaign.id);
        else await toggleCampaignStatus(campaign.id, campaign.status, launching ? selected : undefined);
        router.refresh();
        setOpen(false);
      } catch {
        setError(
          "Could not " + action.toLowerCase() + " this campaign. Refresh to check its current status.",
        );
      }
    });
  }

  return (
    <>
      <button
        type="button"
        className={cn("btn", compact ? "icon" : !pause && "primary")}
        disabled={pending || disabled}
        title={label}
        aria-label={compact ? action + " " + campaign.name : label}
        onClick={() => {
          setOpen(true);
          setError("");
          if (launching) {
            setPlan(undefined);
            select([]);
            start(async () => {
              try {
                const result = await getLaunchPlan(campaign.id);
                setPlan(result);
                select(result.selected);
              } catch {
                setError("Couldn’t load mailbox capacity. Close and try again.");
              }
            });
          }
        }}
      >
        <Icon size={15} />
        {!compact && label}
      </button>
      {open && (
        <Modal
          title={launching ? "Launch review" : label + "?"}
          className={launching ? "!max-w-[620px]" : undefined}
          onClose={() => {
            if (!pending) setOpen(false);
          }}
        >
          <p className="break-words text-sm font-medium">{campaign.name}</p>
          {launching &&
            (plan ? (
              <LaunchReview plan={plan} selected={selected} onChange={select} />
            ) : (
              !error && (
                <p className="muted my-3" role="status">
                  Checking daily capacity…
                </p>
              )
            ))}
          <p className="muted mt-2 text-sm leading-relaxed">{detail}</p>
          {error && (
            <p role="alert" className="mt-3 text-sm text-rose-300">
              {error}
            </p>
          )}
          <footer className="mt-6 flex justify-end gap-2">
            <button className="btn" disabled={pending} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              className={cn("btn", remove ? "danger" : "primary")}
              disabled={pending || offline || blocked}
              onClick={confirm}
            >
              {pending ? "Working…" : label}
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
