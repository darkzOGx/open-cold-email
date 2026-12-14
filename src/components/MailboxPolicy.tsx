"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Flame, Send, Trash2 } from "lucide-react";
import { saveMailboxPolicy } from "@/actions/mailboxes";
import { disconnectEmailAccount } from "@/actions";
import type { MailboxBudget } from "@/lib/mailboxes";
import { useWorkspace } from "./LayoutWrapper";
import { Modal } from "./Modal";
import { ramp } from "@/lib/sending-window";

export function Ramp({ day, cap }: { day: number; cap: number }) {
  const total = ramp(day, cap);
  return (
    <div
      className="ramp"
      role="img"
      aria-label={"28-day plan. Day " + day + ", up to " + total + " original checks per weekday."}
    >
      <div>
        {Array.from({ length: 28 }, (_, i) => {
          const n = ramp(i + 1, cap);
          return (
            <span
              key={i}
              title={"Day " + (i + 1) + " · " + n}
              data-past={i < day}
              style={{ height: (100 * n) / Math.min(35, Math.max(1, cap)) + "%" }}
            />
          );
        })}
      </div>
      <small>
        <span>Day 1</span>
        <span>14</span>
        <span>28</span>
      </small>
    </div>
  );
}

export function MailboxPolicy({ box, close }: { box: MailboxBudget; close: () => void }) {
  const router = useRouter();
  const { demo } = useWorkspace();
  const [warm, setWarm] = useState(box.warmupEnabled);
  const [cap, setCap] = useState(String(box.warmupCap));
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(false);
  const [error, setError] = useState("");
  const max = Math.max(1, Math.min(35, Number(cap) || 1));
  return (
    <Modal
      title={remove ? "Disconnect mailbox?" : "Mailbox policy"}
      className="!max-w-[560px]"
      onClose={() => !busy && close()}
    >
      <p className="break-all font-medium -mt-2 mb-5">{box.email}</p>
      <form
        className="policy-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          const form = new FormData(event.currentTarget);
          setBusy(true);
          setError("");
          try {
            if (remove) {
              await disconnectEmailAccount(box.id);
            } else {
              const result = await saveMailboxPolicy(box.id, {
                dailyLimit: Number(form.get("dailyLimit")),
                warmupCap: Number(cap),
                replyReserve: Number(form.get("replyReserve")),
                warmupEnabled: warm,
                outreachEnabled: form.has("outreachEnabled"),
                controlled: form.has("controlled"),
              });
              if (result.error) {
                setError(result.error);
                return;
              }
            }
            router.refresh();
            close();
          } catch {
            setError("Couldn’t save this change. Refresh and try again.");
          } finally {
            setBusy(false);
          }
        }}
      >
        {remove ? (
          <p>
            Stop new sends and clear the saved connection. Message history stays here. Already claimed mail
            may still go out.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <label>
                Daily limit
                <input
                  className="field"
                  name="dailyLimit"
                  type="number"
                  min={1}
                  max={10000}
                  defaultValue={box.dailyLimit}
                  required
                />
              </label>
              <label>
                Reply reserve
                <input
                  className="field"
                  name="replyReserve"
                  type="number"
                  min={0}
                  max={10000}
                  defaultValue={box.replyReserve}
                  required
                />
              </label>
            </div>
            <p className="muted">
              The limit covers all attempts until midnight UTC. Save some slots for replies.{" "}
              {box.shared && "Addresses on this SMTP login share the lowest limit and highest reserve."}
            </p>
            <label className="policy-option">
              <Send size={17} className="text-violet-300" />
              <span>
                <strong>Campaigns and replies</strong>
                <small>Allow this mailbox to be selected at launch and used in Unibox.</small>
              </span>
              <input
                name="outreachEnabled"
                type="checkbox"
                role="switch"
                defaultChecked={box.outreachEnabled}
              />
            </label>
            <label className="policy-option">
              <Flame size={18} className="warm-ink" />
              <span>
                <strong>28-day warmup</strong>
                <small>
                  {box.canWarm
                    ? "Run routing checks between enrolled accounts on different domains."
                    : "Requires an unblocked address with a matching IMAP username."}
                </small>
              </span>
              <input
                type="checkbox"
                role="switch"
                name="warmupEnabled"
                checked={warm}
                disabled={!box.canWarm && !warm}
                onChange={(e) => setWarm(e.target.checked)}
              />
            </label>
            {warm && (
              <>
                <div className="plan-preview">
                  <label>
                    Daily check cap
                    <input
                      name="warmupCap"
                      className="field"
                      type="number"
                      min={1}
                      max={35}
                      value={cap}
                      onChange={(e) => setCap(e.target.value)}
                      required
                    />
                  </label>
                  <Ramp day={box.day} cap={max} />
                </div>
                <p className="muted">
                  Day {box.day} · Up to {ramp(box.day, max)} checks per weekday, 07:00–19:00 UTC. Observed
                  checks can receive one automated receipt, including outside these hours. Both count toward
                  the limit.
                </p>
                <label className="flex gap-2 items-start">
                  <input type="checkbox" name="controlled" required defaultChecked={box.warmupEnabled} />I
                  control these mailboxes and my provider allows automated test mail.
                </label>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer className="flex flex-wrap items-center justify-end gap-2">
          {!remove && !demo && (
            <button
              className="btn icon mr-auto"
              aria-label="Disconnect mailbox"
              title="Disconnect mailbox"
              type="button"
              onClick={() => setRemove(true)}
              disabled={busy}
            >
              <Trash2 size={15} />
            </button>
          )}
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={() => (remove ? setRemove(false) : close())}
          >
            Cancel
          </button>
          <button className={"btn " + (remove ? "danger" : "primary")} type="submit" disabled={busy}>
            {busy ? "Saving…" : remove ? "Disconnect" : "Save policy"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
