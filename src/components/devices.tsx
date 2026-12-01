"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { api, ApiError } from "./api";
import { ActionButton, Banner, Pixel } from "./ui";

/** Header control: creates a one-time link so another browser or device can open the same campaigns. */
export function DeviceLink() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function create() {
    setError(null); setCopied(false);
    try { setUrl((await api<{ url: string }>("/api/workspace/link", { method: "POST", body: {} })).url); }
    catch (e) { setUrl(null); setError((e as ApiError).message); }
  }
  async function open() { dialog.current?.showModal(); if (!url) await create(); }
  async function copy() {
    if (!url) return;
    try { await navigator.clipboard.writeText(url); setCopied(true); }
    catch { document.querySelector<HTMLInputElement>("#device-link")?.select(); setError("Copy failed. The link is selected: press Ctrl+C."); }
  }

  return (
    <>
      <button type="button" className="btn text-[13px]" onClick={open} data-testid="device-link-open">
        <Pixel name="cloud" size={15} /> Use on another device
      </button>
      <dialog ref={dialog} aria-labelledby="device-h" className="m-auto w-[min(92vw,30rem)] rounded-2xl border border-line bg-canvas p-0 text-ink backdrop:bg-black/40">
        <div className="grid-accent border-b border-line px-5 py-4">
          <h2 id="device-h" className="font-[family-name:var(--font-heading)] text-2xl font-semibold">Use on another device</h2>
          <p className="text-muted">Open your campaigns on a phone or another computer, with no account to create.</p>
        </div>
        <div className="space-y-3 px-5 py-4">
          <ol className="list-decimal space-y-1 pl-5 text-[14px] text-muted">
            <li>Copy the link below and open it on the other device.</li>
            <li>Press <span className="text-ink">Open campaigns here</span> on that page.</li>
          </ol>
          {error && <Banner tone="warn" title={error} />}
          <label className="block">
            <span className="mono text-[11px] uppercase text-muted">One-time link</span>
            <input id="device-link" data-testid="device-link" readOnly className="input mono mt-1 text-[12px]" value={url ?? (error ? "" : "Creating link…")} onFocus={(e) => e.currentTarget.select()} />
          </label>
          <p className="text-[13px] text-muted">Valid for 15 minutes and works once. Anyone who opens it gets access to your campaigns, so share it only with yourself. Create another link for each device.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
          <ActionButton primary onAction={copy} disabled={!url} pendingLabel="Copying…">{copied ? "Copied" : "Copy link"}</ActionButton>
          <ActionButton onAction={create} pendingLabel="Creating…">New link</ActionButton>
          <button type="button" className="btn ml-auto" onClick={() => dialog.current?.close()}>Close</button>
        </div>
      </dialog>
    </>
  );
}

/** Page shown on the device that opens a link. Joining is an explicit click, so link previews cannot use the link up. */
export function JoinPanel({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(token ? null : "This link is incomplete. Create a new one on your other device.");
  async function join() {
    setError(null);
    try { await api("/api/workspace/join", { method: "POST", body: { token } }); router.replace("/"); }
    catch (e) { setError((e as ApiError).message); throw e; }
  }
  return (
    <main className="mx-auto max-w-md p-6">
      <div className="card">
        <div className="grid-accent border-b border-line px-5 py-4">
          <h1 className="font-[family-name:var(--font-heading)] text-3xl font-semibold">Open your campaigns here</h1>
        </div>
        <div className="space-y-3 px-5 py-4">
          <p className="text-muted">This device will show the campaigns from the device that created this link, including creator emails and fees. Continue only if you created the link yourself.</p>
          {error && <Banner tone="bad" title={error} />}
          <ActionButton primary onAction={() => join().catch(() => undefined)} disabled={!token} pendingLabel="Opening…">Open campaigns here</ActionButton>
        </div>
      </div>
    </main>
  );
}

/** Header control for the Owner view: unlock once per device to see every campaign from every browser. */
export function OwnerControl({ owner, onChange }: { owner: boolean; onChange: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false); // the dialog and its password field exist only while open
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function unlock() {
    setError(null);
    try {
      await api("/api/owner/session", { method: "POST", body: { secret } });
      setSecret(""); setShown(false); onChange();
    } catch (e) { setError((e as ApiError).message); }
  }
  async function lock() { await api("/api/owner/session", { method: "DELETE" }).catch(() => undefined); onChange(); }

  if (owner) {
    return (
      <div className="flex items-center gap-1.5" data-testid="owner-active">
        <span className="mono inline-flex items-center gap-1.5 rounded-full border border-accent px-3 py-1 text-[11px] uppercase text-accent"><Pixel name="shield" size={12} />Owner view · all campaigns</span>
        <ActionButton onAction={lock} pendingLabel="Locking…" className="text-[13px]">Lock</ActionButton>
      </div>
    );
  }
  return (
    <>
      <button type="button" className="btn text-[13px]" onClick={() => setShown(true)} data-testid="owner-open">
        <Pixel name="shield" size={15} /> Owner view
      </button>
      {shown && <dialog ref={(el) => { dialog.current = el; if (el && !el.open) el.showModal(); }} onClose={() => setShown(false)} aria-labelledby="owner-h" className="m-auto w-[min(92vw,28rem)] rounded-2xl border border-line bg-canvas p-0 text-ink backdrop:bg-black/40">
        <form onSubmit={(e) => { e.preventDefault(); void unlock(); }}>
          <div className="grid-accent border-b border-line px-5 py-4">
            <h2 id="owner-h" className="font-[family-name:var(--font-heading)] text-2xl font-semibold">Owner view</h2>
            <p className="text-muted">See every campaign from every browser and device. Visitors only ever see their own.</p>
          </div>
          <div className="space-y-3 px-5 py-4">
            {error && <Banner tone="bad" title={error} />}
            <label className="block">
              <span className="mono text-[11px] uppercase text-muted">Owner secret</span>
              <input data-testid="owner-secret" type="password" autoComplete="off" className="input mt-1" value={secret} onChange={(e) => setSecret(e.target.value)} required />
            </label>
            <p className="text-[13px] text-muted">Unlock once per device. Once unlocked, use <span className="text-ink">Use on another device</span> to open the Owner view on a phone without typing the secret.</p>
          </div>
          <div className="flex gap-2 border-t border-line px-5 py-3">
            <button className="btn btn-primary" type="submit" disabled={!secret}>Unlock</button>
            <button className="btn ml-auto" type="button" onClick={() => setShown(false)}>Cancel</button>
          </div>
        </form>
      </dialog>}
    </>
  );
}
