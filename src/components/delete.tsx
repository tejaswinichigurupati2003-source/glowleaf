"use client";
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";
import { ActionButton, Banner, Pixel } from "./ui";

export interface DeleteTarget {
  id: string; name: string; mode: "simulation" | "live"; status: string; total: number; sent: number;
}

const ACTIVE = ["starting", "running", "finalizing"];

/** Confirmation for permanently deleting a campaign. Says plainly what is removed and what cannot be undone. */
export function DeleteDialog({ target, onClose, onDeleted }: { target: DeleteTarget | null; onClose: () => void; onDeleted: (id: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (target && !d.open) d.showModal();
    if (!target && d.open) d.close();
  }, [target]);

  const stops = !!target && target.mode === "live" && ACTIVE.includes(target.status);

  async function remove() {
    if (!target) return;
    setError(null);
    try { await api(`/api/runs/${target.id}`, { method: "DELETE" }); onDeleted(target.id); }
    catch (e) { setError((e as ApiError).message); }
  }

  return (
    <dialog ref={ref} aria-labelledby="delete-h" onClose={() => { setError(null); onClose(); }} data-testid="delete-dialog"
      className="m-auto w-[min(92vw,30rem)] rounded-2xl border border-line bg-canvas p-0 text-ink backdrop:bg-black/40">
      <div className="grid-accent border-b border-line px-5 py-4">
        <h2 id="delete-h" className="font-[family-name:var(--font-heading)] text-2xl font-semibold">Delete this campaign?</h2>
        {target && <p className="text-muted">{target.name} · {target.mode} · {target.status.replace("_", " ")} · {target.total} creator{target.total === 1 ? "" : "s"}</p>}
      </div>
      <div className="space-y-3 px-5 py-4">
        {error && <Banner tone="bad" title={error} />}
        <ul className="space-y-1.5 pl-5 text-[14px] [list-style:disc]">
          <li>Its creators, messages, decisions and queued emails are removed from every device. <span className="font-medium">This cannot be undone.</span></li>
          {stops && <li className="text-warn">This campaign is still running. Deleting it <span className="font-medium">stops it</span>: no more reminders or replies will be sent.</li>}
          {target && target.sent > 0 && <li>{target.sent} email{target.sent === 1 ? " has" : "s have"} already been sent. Deleting cannot recall them or remove copies from Gmail.</li>}
          <li>Creators who asked not to be contacted stay opted out.</li>
        </ul>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-5 py-3">
        <ActionButton onAction={remove} pendingLabel="Deleting…" className="btn-danger"><Pixel name="trash" size={15} />{stops ? "Stop and delete" : "Delete campaign"}</ActionButton>
        <button type="button" className="btn ml-auto" onClick={() => ref.current?.close()}>Cancel</button>
      </div>
    </dialog>
  );
}
