"use client";
import { useRef, useState } from "react";
import { api, ApiError } from "./api";
import type { RunDetail, ValidationError } from "./types";
import { ActionButton, Banner } from "./ui";

interface Invalid { errors: ValidationError[]; context: Record<string, string[]>; notification?: string }

const NOTIFY: Record<string, string> = {
  sent: "An error report was emailed to the uploader.",
  failed: "The error report email could not be sent. Review the errors below.",
  unavailable: "The error report email was not sent because Gmail is not connected.",
  quota_blocked: "The error report email was not sent because the daily report limit was reached.",
  skipped_simulation: "Simulation mode does not send email.",
};

export function UploadPanel({ mode, onCreated }: { mode: "simulation" | "live"; onCreated: (d: RunDetail) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [email, setEmail] = useState("");
  const [campaigns, setCampaigns] = useState<string[] | null>(null);
  const [products, setProducts] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<Invalid | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  /** Fetch the template and put it in the file input, so a first-time visitor can try a simulation in two clicks. */
  async function loadSample() {
    const blob = await (await fetch("/api/template")).blob();
    const f = new File([blob], "Glowleaf_Input_Template.xlsx", { type: blob.type });
    const dt = new DataTransfer();
    dt.items.add(f);
    if (fileRef.current) fileRef.current.files = dt.files;
    setFile(f); setInvalid(null); setCampaigns(["Glow Serum Launch"]); setProducts({ "Glow Serum Launch": "Glow Serum" });
    setMessage("Sample workbook loaded. Add your email and validate. Simulation mode never sends email.");
  }

  async function submit(asMode: "simulation" | "live" = mode) {
    setMessage(null); setInvalid(null);
    if (!file) return setMessage("Choose an .xlsx workbook.");
    if (file.size > 4 * 1024 * 1024) return setMessage("This file is larger than the 4 MB upload limit. Remove unused rows or images and try again.");
    const form = new FormData();
    form.set("file", file); form.set("fallbackEmail", email); form.set("mode", asMode); form.set("products", JSON.stringify(products));
    try {
      const r = await api<{ status: string; campaigns?: string[]; detail?: RunDetail }>("/api/runs", { method: "POST", form });
      if (r.status === "needs_products") { const cs = r.campaigns ?? []; setCampaigns(cs); setProducts((p) => Object.fromEntries(cs.map((c) => [c, p[c] || c]))); setMessage("Confirm the product name for each campaign to continue."); return; }
      if (r.detail) onCreated(r.detail);
    } catch (e) {
      const err = e as ApiError;
      if (err.body.error === "invalid_workbook") {
        setInvalid({ errors: err.body.errors as ValidationError[], context: err.body.context as Record<string, string[]>, notification: err.body.notification as string });
        setCampaigns(null);
      } else setMessage(err.message);
    }
  }

  function jump(e: ValidationError) {
    const id = `err-row-${e.sheet}-${e.row}`;
    setActive(id);
    const el = document.getElementById(id);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus();
  }

  const productsReady = campaigns?.every((c) => (products[c] ?? "").trim()) ?? true;

  return (
    <section aria-labelledby="upload-h" className="space-y-4">
      <div className="card">
        <div className="grid-accent border-b border-line px-4 py-3">
          <h2 id="upload-h" className="font-[family-name:var(--font-heading)] text-2xl font-semibold">New campaign upload</h2>
          <p className="text-muted">Uploading validates and previews only. Nothing is sent until you start the run.</p>
        </div>
        <div className="grid gap-4 p-4 md:grid-cols-2">
          <label className="block">
            <span className="mono text-[11px] uppercase text-muted">Workbook (.xlsx)</span>
            <input ref={fileRef} data-testid="file" type="file" accept=".xlsx" className="input mt-1" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setCampaigns(null); setInvalid(null); }} />
          </label>
          <label className="block">
            <span className="mono text-[11px] uppercase text-muted">Uploader / report email</span>
            <input data-testid="email" type="email" className="input mt-1" placeholder="you@brand.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {campaigns && campaigns.map((c) => (
            <label key={c} className="block md:col-span-2">
              <span className="mono text-[11px] uppercase text-muted">Product for campaign “{c}”</span>
              <input data-testid="product" className="input mt-1" value={products[c] ?? ""} onChange={(e) => setProducts({ ...products, [c]: e.target.value })} required />
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
          <ActionButton primary onAction={() => submit()} pendingLabel="Validating…" disabled={!file || !email || !productsReady}>
            {campaigns ? "Validate and preview" : "Upload and validate"}
          </ActionButton>
          <ActionButton onAction={loadSample} pendingLabel="Loading…">Use sample workbook</ActionButton>
          <a className="text-accent underline" href="/api/template" download>Download template</a>
          {invalid && mode === "live" && <ActionButton onAction={() => submit("simulation")} pendingLabel="Validating…" disabled={!file}>Run as a simulation instead</ActionButton>}
          <span className="mono ml-auto text-[11px] uppercase text-muted">Mode: {mode}</span>
        </div>
      </div>

      {message && <Banner tone="info" title={message} />}
      {invalid && (
        <div className="space-y-3" data-testid="validation-errors">
          <Banner tone="bad" title={`${invalid.errors.length} problem${invalid.errors.length === 1 ? "" : "s"} found. No creator emails were sent.`}>
            {NOTIFY[invalid.notification ?? ""] ?? ""}
          </Banner>
          <div className="card overflow-x-auto">
            <table className="w-full text-left">
              <caption className="sr-only">Validation errors</caption>
              <thead className="bg-section"><tr>{["Sheet", "Row", "Field", "Problem"].map((h) => <th key={h} className="mono px-3 py-2 text-[11px] uppercase text-muted">{h}</th>)}</tr></thead>
              <tbody>
                {invalid.errors.map((e, i) => (
                  <tr key={i} className="border-t border-line">
                    <td className="px-3 py-2">{e.sheet}</td>
                    <td className="mono px-3 py-2">{e.row || "-"}</td>
                    <td className="mono px-3 py-2">{e.field}</td>
                    <td className="px-3 py-2">
                      {e.row ? <button className="text-left text-accent underline" onClick={() => jump(e)}>{e.message}</button> : e.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card overflow-x-auto">
            <div className="border-b border-line bg-section px-3 py-2 font-semibold">Affected rows</div>
            <table className="w-full text-left">
              <tbody>
                {Object.entries(invalid.context).map(([k, cells]) => {
                  const [sheet, row] = k.split(":");
                  const id = `err-row-${sheet}-${row}`;
                  return (
                    <tr key={k} id={id} tabIndex={-1} className={`border-t border-line ${active === id ? "bg-blush" : ""}`}>
                      <td className="mono px-3 py-2 text-muted">{sheet} · row {row}</td>
                      {cells.map((c, i) => <td key={i} className="mono px-3 py-2">{c || <span className="text-bad">empty</span>}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
