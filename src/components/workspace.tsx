"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "./api";
import type { Failure, InvRow, RunDetail, RunSummary, SiteStatus } from "./types";
import { ActionButton, Banner, inr, OUTCOME_LABEL, OutcomeBadge, Pixel, Segments, type Outcome } from "./ui";
import { MailActivity } from "./activity";
import { FormatGuide, Guardrails, Hero, HowItWorks } from "./landing";
import { DeleteDialog, type DeleteTarget } from "./delete";
import { DeviceLink, OwnerControl } from "./devices";
import { Overview } from "./overview";
import { UploadPanel } from "./upload";

type Filter = Outcome | "OPEN" | null;
type SortKey = "inviteId" | "creatorName" | "offerPaise" | "outcome" | "stage";
const ACTIVE = ["starting", "running", "finalizing"];

export function Workspace({ turnstileSiteKey }: { turnstileSiteKey: string }) {
  const [site, setSite] = useState<SiteStatus | null>(null);
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [owner, setOwner] = useState(false);
  const [openView, setOpenView] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<DeleteTarget | null>(null);
  const [jumpToUpload, setJumpToUpload] = useState(0);

  // "+ New upload": land on the home view, scroll the upload form into view and focus its file field.
  useEffect(() => {
    if (!jumpToUpload) return;
    document.getElementById("new-upload")?.scrollIntoView({ block: "start" });
    document.querySelector<HTMLInputElement>("#new-upload [data-testid=file]")?.focus({ preventScroll: true });
  }, [jumpToUpload]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [picked, setMode] = useState<"simulation" | "live" | null>(null);
  const mode: "simulation" | "live" = picked ?? (site?.liveEnabled ? "live" : "simulation"); // real outreach is the default whenever it is available
  const [notice, setNotice] = useState<{ tone: "bad" | "warn" | "info"; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    try { const r = await api<{ runs: RunSummary[]; owner?: boolean; open?: boolean }>("/api/runs"); setRuns(r.runs); setOwner(!!r.owner); setOpenView(!!r.open); }
    catch (e) { setLoadError((e as ApiError).message); setRuns([]); }
  }, []);
  const loadDetail = useCallback(async (id: string) => {
    try { setDetail(await api<RunDetail>(`/api/runs/${id}`)); } catch (e) { setNotice({ tone: "bad", text: (e as ApiError).message }); }
  }, []);

  useEffect(() => {
    api<SiteStatus>("/api/status").then(setSite).catch(() => setSite(null));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (!activeId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadDetail(activeId);
  }, [activeId, loadDetail]);

  // Poll while a run is active. Updates replace data in place, so selection and scroll are preserved.
  const running = detail && ACTIVE.includes(detail.run.status);
  useEffect(() => {
    if (!running || !activeId) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") loadDetail(activeId); }, 5000);
    return () => clearInterval(t);
  }, [running, activeId, loadDetail]);

  const status = detail?.run.status;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (status) loadRuns(); // keep the sidebar status in step with the open run
  }, [status, loadRuns]);

  // Returning to the home overview always shows current numbers, not the list from when it was last open.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!activeId) loadRuns();
  }, [activeId, loadRuns]);

  // Keep the home overview fresh while any campaign is still running.
  const anyActive = !!runs?.some((r) => ACTIVE.includes(r.status));
  useEffect(() => {
    if (activeId || !anyActive) return;
    const t = setInterval(() => { if (document.visibilityState === "visible") loadRuns(); }, 15000);
    return () => clearInterval(t);
  }, [activeId, anyActive, loadRuns]);

  const toTarget = (r: RunSummary): DeleteTarget => ({ id: r.id, name: r.campaigns.join(", ") || "Campaign", mode: r.mode, status: r.status, total: r.total, sent: r.emailsSent });
  const afterDelete = (id: string) => {
    setPendingDelete(null);
    if (activeId === id) { setActiveId(null); setDetail(null); }
    loadRuns();
    setNotice({ tone: "info", text: "Campaign deleted." });
  };

  const adopt = (d: RunDetail) => { setDetail(d); setActiveId(d.run.id); loadRuns(); };

  return (
    <div className="min-h-screen bg-section">
      <header className="sticky top-0 z-10 border-b border-line bg-canvas/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5 text-copper"><Pixel name="leaf" size={22} />
            <span className="font-[family-name:var(--font-heading)] text-3xl font-semibold leading-none tracking-tight text-ink">glowleaf<span className="text-copper">.</span></span>
            <span className="mono hidden text-[11px] uppercase tracking-wider text-muted sm:inline">Creator operations</span></div>
          <div role="group" aria-label="Mode for new uploads" className="ml-auto flex overflow-hidden rounded-full border border-line-strong bg-canvas p-0.5">
            {(["simulation", "live"] as const).map((m) => (
              <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}
                className={`mono rounded-full px-4 py-1.5 text-[11px] uppercase tracking-wide ${mode === m ? "bg-accent text-accent-ink" : "bg-transparent text-muted hover:text-ink"}`}>{m}</button>
            ))}
          </div>
          {openView && !owner && <span className="mono hidden items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[11px] uppercase text-muted md:inline-flex" data-testid="open-view"><Pixel name="shield" size={12} />Open view · all campaigns · read-only</span>}
          <OwnerControl owner={owner} onChange={() => { setActiveId(null); setDetail(null); loadRuns(); }} />
          <DeviceLink />
          <SiteHealth site={site} />
        </div>
      </header>

      <div className="mx-auto grid max-w-[1500px] gap-4 p-4 lg:grid-cols-[220px_1fr]">
        <nav aria-label="Campaigns" className="card h-fit">
          <div className="border-b border-line bg-section px-3 py-2 font-semibold">Campaign runs</div>
          <ul>
            <li><button className={`w-full px-3 py-2 text-left hover:bg-section ${!activeId ? "font-semibold text-accent" : ""}`} onClick={() => { setActiveId(null); setDetail(null); setJumpToUpload((n) => n + 1); }}>+ New upload</button></li>
            {runs === null && <li className="px-3 py-2 text-muted">Loading…</li>}
            {runs?.length === 0 && <li className="px-3 py-2 text-muted">No runs yet. Upload a workbook to begin, or open a device link from your other browser. Are you the owner? Use Owner view in the header to see every campaign.</li>}
            {runs?.map((r) => (
              <li key={r.id} className="relative border-t border-line">
                <button aria-current={activeId === r.id} className={`w-full px-3 py-2 text-left hover:bg-section ${r.canAct ? "pr-11" : ""} ${activeId === r.id ? "bg-blush" : ""}`} onClick={() => setActiveId(r.id)}>
                  <div className="truncate font-medium">{r.campaigns.join(", ") || "Campaign"}</div>
                  <div className="mono text-[11px] uppercase text-muted">{r.mode} · {r.status.replace("_", " ")}</div>
                </button>
                {r.canAct && (
                  <button type="button" data-testid="delete-run" aria-label={`Delete ${r.campaigns.join(", ") || "campaign"} (${r.mode}, ${r.status.replace("_", " ")})`}
                    onClick={() => setPendingDelete(toTarget(r))} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-muted hover:bg-section hover:text-bad"><Pixel name="trash" size={16} /></button>
                )}
              </li>
            ))}
          </ul>
        </nav>

        <main className="min-w-0 space-y-4">
          {loadError && <Banner tone="bad" title="Could not load your runs" >{loadError}</Banner>}
          {site?.database === "not_configured" && <Banner tone="warn" title="Database setup pending">The database is not configured, so uploads are unavailable. See docs/SETUP.md.</Banner>}
          {notice && (
            <div className="flex items-start gap-2"><div className="flex-1"><Banner tone={notice.tone} title={notice.text} /></div>
              <button className="btn" onClick={() => setNotice(null)}>Dismiss</button></div>
          )}
          {!detail && (
            <>
              <Hero compact={!!runs?.length} />
              {!!runs?.length && <Overview runs={runs} onOpen={setActiveId} onDelete={(r) => setPendingDelete(toTarget(r))} />}
              <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
                <div id="new-upload" className="min-w-0 scroll-mt-20 space-y-4">
                  <UploadPanel mode={mode} onCreated={adopt} />
                  <HowItWorks />
                </div>
                <FormatGuide />
              </div>
              <Guardrails />
            </>
          )}
          {detail && <RunView d={detail} site={site} turnstileSiteKey={turnstileSiteKey} setDetail={setDetail} setNotice={setNotice}
            onDelete={() => setPendingDelete({ id: detail.run.id, name: Object.keys(detail.run.products).join(", "), mode: detail.run.mode, status: detail.run.status, total: detail.invitations.length, sent: detail.outbox.filter((o) => o.purpose === "creator" && o.status === "sent").length })} />}
          <DeleteDialog target={pendingDelete} onClose={() => setPendingDelete(null)} onDeleted={afterDelete} />
        </main>
      </div>
    </div>
  );
}

function SiteHealth({ site }: { site: SiteStatus | null }) {
  const gmail = !site ? "Checking…" : site.gmail === "connected" ? "Gmail connected" : site.gmail === "reauth_required" ? "Gmail reconnect required" : "Gmail setup pending";
  const bad = site && site.gmail !== "connected";
  return (
    <div className="flex items-center gap-2 text-[12px]" aria-label="Mailbox health">
      <span className={`mono inline-flex items-center gap-1.5 rounded-full border px-3 py-1 uppercase ${bad ? "border-warn text-warn" : "border-ok text-ok"}`}>
        <Pixel name="mail" size={11} />{gmail}
      </span>
      {site && !site.liveEnabled && <span className="mono hidden rounded-full border border-line px-3 py-1 uppercase text-muted md:inline">Live disabled</span>}
    </div>
  );
}

function RunView({ d, site, turnstileSiteKey, setDetail, setNotice, onDelete }: {
  d: RunDetail; site: SiteStatus | null; turnstileSiteKey: string; setDetail: (d: RunDetail) => void; onDelete: () => void;
  setNotice: (n: { tone: "bad" | "warn" | "info"; text: string } | null) => void;
}) {
  const [filter, setFilter] = useState<Filter>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "inviteId", dir: 1 });
  const [selected, setSelected] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const r = d.run;

  const act = async (path: string, body?: unknown, label = "Action") => {
    try { setDetail(await api<RunDetail>(path, { method: "POST", body: body ?? {} })); setNotice(null); }
    catch (e) {
      const err = e as ApiError;
      setNotice({ tone: "bad", text: `${label} failed: ${err.message}` });
      if (err.body.detail) setDetail(err.body.detail as RunDetail);
      else api<RunDetail>(`/api/runs/${r.id}`).then(setDetail).catch(() => {});
    }
  };

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = d.invitations.filter((i) =>
      (filter === null || (filter === "OPEN" ? !i.outcome : i.outcome === filter)) &&
      (!needle || [i.inviteId, i.creatorName, i.creatorEmail, i.campaign].some((s) => s.toLowerCase().includes(needle))));
    const val = (i: InvRow) => (sort.key === "outcome" ? i.outcome ?? "" : i[sort.key]);
    return [...list].sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sort.dir);
  }, [d.invitations, filter, q, sort]);

  const sel = d.invitations.find((i) => i.id === selected) ?? null;
  const clock = r.simClock ? new Date(r.simClock) : new Date();
  const elapsed = r.startedAt ? Math.max(0, (clock.getTime() - new Date(r.startedAt).getTime()) / 60000) : 0;
  const live = r.mode === "live";
  const viewOnly = d.canAct === false;
  const liveBlocked = live && !(site?.liveEnabled);
  const blockingFailures = d.failures.filter((f) => f.blocking);
  const startNeedsToken = live && r.status === "uploaded" && !!turnstileSiteKey;

  const toggle = (f: Filter) => {
    setFilter(filter === f ? null : f);
    // bring the filtered table into view so the effect of the click is visible
    requestAnimationFrame(() => document.getElementById("invitations-section")?.scrollIntoView({ block: "nearest" }));
  };
  const th = (key: SortKey, label: string) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className="mono bg-section px-3 py-2 text-[11px] uppercase text-muted">
      <button className="uppercase hover:text-ink" onClick={() => setSort({ key, dir: sort.key === key ? (sort.dir === 1 ? -1 : 1) : 1 })}>
        {label}{sort.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="grid-accent flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <h2 className="font-[family-name:var(--font-heading)] text-2xl font-semibold">{Object.keys(r.products).join(", ")}</h2>
          <span className="mono rounded-full border border-line bg-canvas px-3 py-0.5 text-[11px] uppercase">{r.mode}</span>
          <span className="mono rounded-full border border-line bg-canvas px-3 py-0.5 text-[11px] uppercase" data-testid="run-status">{r.status.replace("_", " ")}</span>
          {!viewOnly && <button type="button" className="btn ml-auto text-[13px] hover:!border-bad hover:!text-bad" data-testid="delete-campaign" onClick={onDelete}><Pixel name="trash" size={15} />Delete campaign</button>}
          {r.businessCompletedAt && <span className="mono text-[11px] uppercase text-ok">Business complete{r.reportingCompletedAt ? " · report sent" : " · report pending"}</span>}
        </div>
        <div className="grid gap-4 p-4 md:grid-cols-3">
          <div>
            <div className="mono text-[11px] uppercase text-muted">Two-hour window{r.mode === "simulation" ? " (simulated clock)" : ""}</div>
            <Segments total={24} filled={Math.min(24, Math.floor(elapsed / 5))} label="Elapsed time in window" />
            <div className="mono mt-1 text-[12px]">{r.startedAt ? `${Math.min(120, Math.floor(elapsed))} / 120 min` : "Not started"}</div>
          </div>
          <div>
            <div className="mono text-[11px] uppercase text-muted">Accounted for</div>
            <Segments total={Math.max(1, d.invitations.length)} filled={d.invitations.length - d.counts.OPEN} label="Invitations accounted for" tone="ok" />
            <div className="mono mt-1 text-[12px]">{d.invitations.length - d.counts.OPEN} / {d.invitations.length}</div>
          </div>
          <div>
            <div className="mono text-[11px] uppercase text-muted">Processing health</div>
            <div className="mt-1 flex items-center gap-2">
              {r.mode === "simulation" ? <span className="text-muted">Isolated simulation. No email is sent.</span>
                : r.heartbeatStale ? <span className="text-warn font-semibold">Stale: no heartbeat for over 5 minutes</span>
                : r.heartbeatAt ? <span className="text-ok">Healthy · last cycle <span className="mono">{new Date(r.heartbeatAt).toLocaleTimeString()}</span></span>
                : <span className="text-muted">Not started</span>}
            </div>
            {live && d.gmail !== "connected" && <div className="text-warn font-semibold">{d.gmail === "reauth_required" ? "Gmail reconnect required" : "Gmail setup pending"}</div>}
          </div>
        </div>
      </div>

      {r.status === "uploaded" && (
        <Preview d={d} blocked={liveBlocked} startNeedsToken={startNeedsToken} token={token} setToken={setToken} siteKey={turnstileSiteKey}
          viewOnly={viewOnly} onStart={() => act(`/api/runs/${r.id}/start`, { turnstileToken: token }, "Start")} />
      )}

      {r.status === "start_failed" && !viewOnly && (
        <Banner tone="bad" title="Run did not start. Nothing was sent to creators.">
          <ActionButton primary onAction={() => act(`/api/runs/${r.id}/retry`, { restart: true }, "Retry start")} pendingLabel="Retrying…">Retry start</ActionButton>
        </Banner>
      )}

      {r.mode === "simulation" && ACTIVE.includes(r.status) && !viewOnly && (
        <div className="card flex flex-wrap items-center gap-2 px-4 py-3" role="group" aria-label="Simulation controls">
          <span className="mono text-[11px] uppercase text-muted">Simulated clock</span>
          <span className="mono">{clock.toLocaleTimeString()}</span>
          {[15, 30, 60].map((m) => (
            <ActionButton key={m} onAction={() => act(`/api/runs/${r.id}/sim`, { action: "advance", minutes: m }, "Advance clock")} pendingLabel="Advancing…">+{m} min</ActionButton>
          ))}
          <span className="text-muted">Reminders fire at 60 min; finalization at 120 min.</span>
        </div>
      )}

      {r.status !== "uploaded" && (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5" role="group" aria-label="Filter by outcome">
            {(["OPEN", "CONFIRMED", "ESCALATED", "DECLINED", "NO_RESPONSE"] as const).map((k) => (
              <button key={k} aria-pressed={filter === k} data-testid={`counter-${k}`} onClick={() => toggle(k)}
                className={`card flex items-center justify-between px-3 py-2 text-left transition-colors ${filter === k ? "border-accent bg-accent text-accent-ink" : "hover:border-accent hover:bg-blush"}`}>
                <span className={filter === k ? "font-medium" : "text-muted"}>{OUTCOME_LABEL(k)}</span>
                <span className="mono text-xl font-medium">{d.counts[k]}</span>
              </button>
            ))}
          </div>

          <MailActivity d={d} onSelect={(id) => setSelected(id)} />
          <AttentionQueue d={d} onRetry={(path, body, label) => act(path, body, label)} onSelect={(id) => setSelected(id)} />

          <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
            <section id="invitations-section" className="card min-w-0" aria-label="Invitations">
              <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
                <input aria-label="Search invitations" placeholder="Search creator, ID, campaign" className="input max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />
                {filter && <button className="btn" onClick={() => setFilter(null)}>Clear filter: {OUTCOME_LABEL(filter)}</button>}
                <span className="mono ml-auto text-[11px] uppercase text-muted">{rows.length} of {d.invitations.length}</span>
              </div>
              <div ref={tableRef} className="max-h-[520px] overflow-auto">
                <table className="w-full text-left" data-testid="invitations">
                  <thead className="sticky top-0"><tr>{th("inviteId", "Invite")}{th("creatorName", "Creator")}{th("offerPaise", "Offer")}{th("outcome", "Outcome")}{th("stage", "Stage")}</tr></thead>
                  <tbody>
                    {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-muted">{filter ? `No ${OUTCOME_LABEL(filter).toLowerCase()} invitations in this run.` : "No invitations match."}</td></tr>}
                    {rows.map((i) => (
                      <tr key={i.id} aria-selected={selected === i.id} className={`border-t border-line hover:bg-section ${selected === i.id ? "bg-blush" : ""}`}>
                        <td className="mono px-3 py-2">
                          <button className="text-accent underline" onClick={() => setSelected(i.id)} aria-label={`Open ${i.inviteId}`}>{i.inviteId}</button>
                          {i.errors.length > 0 && <span className="ml-1 text-bad" title="Has errors"><Pixel name="alert" size={11} /></span>}
                        </td>
                        <td className="px-3 py-2"><div className="font-medium">{i.creatorName}</div><div className="mono text-[11px] text-muted">{i.creatorEmail}</div></td>
                        <td className="mono px-3 py-2">{inr(i.confirmedPaise ?? i.offerPaise)}</td>
                        <td className="px-3 py-2"><OutcomeBadge outcome={i.outcome} /></td>
                        <td className="mono px-3 py-2 text-[11px] uppercase text-muted">{i.stage.replace("_", " ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <DetailPanel inv={sel} d={d} onSimReply={(inviteId, text) => act(`/api/runs/${r.id}/sim`, { action: "reply", inviteId, text }, "Simulated reply")} />
          </div>
        </>
      )}
      {blockingFailures.length > 0 && <span className="sr-only" role="status">{blockingFailures.length} items need attention</span>}
    </div>
  );
}

function Preview({ d, blocked, viewOnly, startNeedsToken, token, setToken, siteKey, onStart }: {
  d: RunDetail; blocked: boolean; viewOnly: boolean; startNeedsToken: boolean; token: string | null; setToken: (t: string | null) => void; siteKey: string; onStart: () => Promise<void>;
}) {
  const live = d.run.mode === "live";
  return (
    <section className="card" aria-labelledby="preview-h" data-testid="preview">
      <div className="grid-accent border-b border-line px-4 py-3">
        <h3 id="preview-h" className="font-[family-name:var(--font-heading)] text-2xl font-semibold">Preflight preview</h3>
        <p className="text-muted">Review recipients and terms. No email has been sent. Maximum fee exposure is the ceiling of approved maximum fees, not an approved campaign budget.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead><tr>{["Invite", "Creator", "Product", "Deliverables", "Deadline", "Offer", "Max exposure", "Manager"].map((h) => <th key={h} className="mono bg-section px-3 py-2 text-[11px] uppercase text-muted">{h}</th>)}</tr></thead>
          <tbody>
            {d.invitations.map((i) => (
              <tr key={i.id} className="border-t border-line">
                <td className="mono px-3 py-2">{i.inviteId}</td>
                <td className="px-3 py-2"><div>{i.creatorName}</div><div className="mono text-[11px] text-muted">{i.creatorEmail}</div></td>
                <td className="px-3 py-2">{i.product}</td><td className="px-3 py-2">{i.deliverables}</td>
                <td className="mono px-3 py-2">{i.postDeadline}</td>
                <td className="mono px-3 py-2">{inr(i.standardPaise)}</td><td className="mono px-3 py-2">{inr(i.maxPaise)}</td>
                <td className="mono px-3 py-2 text-[11px]">{i.managerEmail}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="border-t border-line bg-section"><td colSpan={6} className="px-3 py-2 text-right text-muted">Maximum fee exposure</td><td className="mono px-3 py-2 font-medium" data-testid="exposure">{inr(d.maxExposurePaise)}</td><td /></tr></tfoot>
        </table>
      </div>
      {d.sampleOutreach && (
        <div className="border-t border-line p-4">
          <div className="mono text-[11px] uppercase text-muted">Sample outreach · to {d.sampleOutreach.to}</div>
          <div className="mt-1 font-medium">{d.sampleOutreach.subject}</div>
          <pre className="mt-1 whitespace-pre-wrap rounded-xl border border-line bg-section p-3 text-[13px]">{d.sampleOutreach.body}</pre>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
        {startNeedsToken && <Turnstile siteKey={siteKey} onToken={setToken} />}
        <ActionButton primary onAction={onStart} pendingLabel="Starting…" disabled={blocked || viewOnly || (startNeedsToken && !token)}
          title={blocked ? "Live outreach is unavailable until integrations are configured" : undefined}>
          {live ? "Start live outreach" : "Start simulation"}
        </ActionButton>
        {viewOnly && <span className="text-muted">View only: this campaign belongs to another browser, so it can only be started from there.</span>}
        {!viewOnly && blocked && <span className="text-warn font-semibold">Live outreach unavailable: Gmail setup pending or integrations incomplete.</span>}
        {live && !blocked && !viewOnly && <span className="text-muted">Real emails will be sent to the creators above.</span>}
      </div>
    </section>
  );
}

function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (t: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const w = window as unknown as { turnstile?: { render: (el: HTMLElement, o: object) => string; remove: (id: string) => void } };
    let id: string | undefined;
    const mount = () => { if (ref.current && w.turnstile && !id) id = w.turnstile.render(ref.current, { sitekey: siteKey, callback: onToken, "expired-callback": () => onToken(null), "error-callback": () => onToken(null) }); };
    if (w.turnstile) mount();
    else {
      let s = document.querySelector<HTMLScriptElement>("script[data-turnstile]");
      if (!s) { s = document.createElement("script"); s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async = true; s.dataset.turnstile = "1"; document.head.appendChild(s); }
      s.addEventListener("load", mount);
    }
    return () => { if (id) w.turnstile?.remove(id); };
  }, [siteKey, onToken]);
  return <div ref={ref} aria-label="Verification challenge" />;
}

function AttentionQueue({ d, onRetry, onSelect }: { d: RunDetail; onRetry: (path: string, body: unknown, label: string) => Promise<void>; onSelect: (id: string) => void }) {
  const stuck = d.outbox.filter((o) => ["failed", "uncertain", "quota_blocked"].includes(o.status));
  return (
    <section className="card" aria-labelledby="attn-h" data-testid="attention">
      <div className="flex items-center gap-2 border-b border-line bg-section px-3 py-2">
        <Pixel name="alert" size={19} className={d.failures.length ? "text-warn" : "text-muted"} />
        <h3 id="attn-h" className="font-[family-name:var(--font-heading)] text-xl font-semibold">Needs attention</h3>
        <span className="mono ml-auto text-[11px] uppercase text-muted">{d.failures.length} open</span>
      </div>
      {d.failures.length === 0 && <p className="px-3 py-3 text-muted">Nothing needs attention. Failures stay here until resolved.</p>}
      <ul>
        {d.failures.map((f: Failure) => {
          const outboxId = f.operation.startsWith("send:") ? f.operation.slice(5) : f.operation.startsWith("quota:") ? f.operation.slice(6) : null;
          const canRetry = d.canAct !== false && outboxId && stuck.some((o) => o.id === outboxId);
          const inv = d.invitations.find((i) => i.id === f.invitationId);
          return (
            <li key={f.id} className="border-t border-line px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`mono rounded-full border px-2.5 py-0.5 text-[11px] uppercase ${f.blocking ? "border-bad text-bad" : "border-warn text-warn"}`}>{f.blocking ? "Blocking" : "Delayed"}</span>
                <span className="font-medium">{f.explanation}</span>
              </div>
              <div className="mt-1 text-muted">Next: {f.nextAction}</div>
              <div className="mono mt-1 text-[11px] text-muted">attempts {f.attempts} · {new Date(f.at).toLocaleString()} · ref {f.correlationId.slice(0, 8)} · {f.operation.split(":")[0]}</div>
              <div className="mt-2 flex gap-2">
                {inv && <button className="btn" onClick={() => onSelect(inv.id)}>Open {inv.inviteId}</button>}
                {canRetry && <ActionButton onAction={() => onRetry(`/api/runs/${d.run.id}/retry`, { outboxId }, "Retry")} pendingLabel="Retrying…">Retry</ActionButton>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const PRESETS = [
  ["Accept offer", "Yes, I accept the offer for the stated deliverables."],
  ["Ask ₹12,000", "My rate is ₹12,000."],
  ["Ask ₹18,000", "My rate is ₹18,000."],
  ["Sounds interesting", "Sounds interesting."],
  ["Conditional", "₹12,000 works, provided it includes exclusivity."],
  ["Opt out", "Stop emailing me."],
] as const;

function DetailPanel({ inv, d, onSimReply }: { inv: InvRow | null; d: RunDetail; onSimReply: (inviteId: string, text: string) => Promise<void> }) {
  const [text, setText] = useState("");
  if (!inv) return <aside className="card p-4 text-muted" aria-label="Invitation detail">Select an invitation to see its terms, messages and decision evidence.</aside>;
  const canSim = d.canAct !== false && d.run.mode === "simulation" && ACTIVE.includes(d.run.status) && !inv.outcome && inv.stage !== "INITIAL_PENDING";
  const fails = d.failures.filter((f) => f.invitationId === inv.id);
  return (
    <aside className="card min-w-0" aria-label="Invitation detail" data-testid="detail">
      <div className="grid-accent border-b border-line px-4 py-3">
        <div className="mono text-[11px] uppercase text-muted">{inv.inviteId}</div>
        <h3 className="font-[family-name:var(--font-heading)] text-2xl font-semibold">{inv.creatorName}</h3>
        <OutcomeBadge outcome={inv.outcome} />
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 p-4">
        {([["Product", inv.product], ["Deliverables", inv.deliverables], ["Post by", inv.postDeadline], ["Manager", inv.managerEmail],
          ["Current offer", inr(inv.offerPaise)], ["Confirmed fee", inr(inv.confirmedPaise)]] as const).map(([k, v]) => (
          <div key={k}><dt className="mono text-[11px] uppercase text-muted">{k}</dt><dd className="mono break-words text-[13px]">{v}</dd></div>
        ))}
      </dl>
      <div className="border-t border-line px-4 py-3"><div className="mono text-[11px] uppercase text-muted">Next action</div><div>{inv.nextAction ?? "Awaiting next step"}</div></div>
      {fails.length > 0 && <div className="border-t border-line px-4 py-3">{fails.map((f) => <Banner key={f.id} tone="bad" title={f.explanation}>{f.nextAction}</Banner>)}</div>}
      {canSim && (
        <div className="border-t border-line px-4 py-3">
          <div className="mono text-[11px] uppercase text-muted">Simulate a creator reply</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {PRESETS.map(([label, t]) => <ActionButton key={label} onAction={() => onSimReply(inv.inviteId, t)} pendingLabel="Sending…">{label}</ActionButton>)}
          </div>
          <form className="mt-2 flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (text.trim()) { await onSimReply(inv.inviteId, text); setText(""); } }}>
            <input aria-label="Custom simulated reply" className="input" placeholder="Type a reply" value={text} onChange={(e) => setText(e.target.value)} />
            <button className="btn" type="submit" disabled={!text.trim()}>Send</button>
          </form>
        </div>
      )}
      <div className="border-t border-line px-4 py-3">
        <div className="mono mb-2 text-[11px] uppercase text-muted">Conversation and decisions</div>
        {inv.messages.length === 0 && <p className="text-muted">No messages yet.</p>}
        <ol className="space-y-3">
          {inv.messages.map((m) => {
            const dec = m.decision as { facts?: { intent: string; evidence: string }; action?: string[]; outcome?: string; late?: boolean } | null;
            return (
              <li key={m.id} className={`rounded-xl border p-3 ${m.direction === "inbound" ? "border-accent" : "border-line bg-section"}`}>
                <div className="mono flex justify-between text-[11px] uppercase text-muted"><span>{m.direction === "inbound" ? "Creator" : "Glowleaf"} · {m.kind}</span><span>{new Date(m.at).toLocaleTimeString()}</span></div>
                <div className="font-medium">{m.subject}</div>
                <pre className="whitespace-pre-wrap text-[13px]">{m.body}</pre>
                {dec?.facts && (
                  <div className="mono mt-2 border-t border-line pt-2 text-[11px]">
                    <div>Interpreted: {dec.facts.intent}{dec.late ? " (late, did not reopen)" : ""}</div>
                    {dec.facts.evidence && <div>Evidence: “{dec.facts.evidence}”</div>}
                    {dec.action && <div>Action: {dec.action.join(", ") || "none"}{dec.outcome ? ` → ${dec.outcome}` : ""}</div>}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </aside>
  );
}
