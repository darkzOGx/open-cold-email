"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pause, Play } from "lucide-react";
import { setDeliveryPaused } from "@/actions/mailboxes";
import { useWorkspace } from "./LayoutWrapper";
import { Modal } from "./Modal";

export function DeliverySwitch({ paused }: { paused: boolean }) {
  const { workers, demo } = useWorkspace();
  const [pending, start] = useTransition();
  const [open, show] = useState(false);
  const [error, fail] = useState(false);
  const router = useRouter();
  const label = paused ? "Resume delivery" : "Pause all delivery";
  return (
    <>
      <button className="btn" disabled={!demo && !workers} onClick={() => show(true)}>
        {paused ? <Play size={15} /> : <Pause size={15} />}
        {label}
      </button>
      {open && (
        <Modal title={label + "?"} onClose={() => !pending && show(false)}>
          <p className="muted leading-relaxed">
            {paused
              ? "Active campaigns, warmup checks and replies can send again. Check the selected mailboxes and schedules first."
              : "Stop new campaign sends, replies and warmup checks across the workspace. Mail already in progress may still go out. Inbox sync will continue."}
          </p>
          {demo && <p className="mt-3">Only sample data will change.</p>}
          {error && <p role="alert">Couldn’t update the workspace. Please refresh.</p>}
          <footer className="mt-6 flex flex-wrap justify-end gap-2">
            <button className="btn" disabled={pending} onClick={() => show(false)}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  try {
                    await setDeliveryPaused(!paused);
                    router.refresh();
                    show(false);
                  } catch {
                    fail(true);
                  }
                })
              }
            >
              {label}
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
