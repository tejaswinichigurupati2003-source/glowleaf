"use client";
import { useMemo, useState } from "react";
import type { RunSummary } from "./types";
import { inr, Pixel } from "./ui";

type Key = "CONFIRMED" | "ESCALATED" | "DECLINED" | "NO_RESPONSE" | "OPEN";
const ORDER: Key[] = ["CONFIRMED", "ESCALATED", "DECLINED", "NO_RESPONSE", "OPEN"];
const META: Record<Key, { label: string; bar: string; dot: string }> = {
  CONFIRMED: { label: "Confirmed", bar: "bg-ok", dot: "bg-ok" },
  ESCALATED: { label: "Escalated", bar: "bg-warn", dot: "bg-warn" },
  DECLINED: { label: "Declined", bar: "bg-bad", dot: "bg-bad" },
  NO_RESPONSE: { label: "No response", bar: "bg-[#b9aab1]", dot: "bg-[#b9aab1]" },
  OPEN: { label: "In progress", bar: "bg-copper", dot: "bg-copper" },
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Not started";

/** One segment per creator, coloured by outcome and always paired with a legend label. */
function OutcomeBar({ counts, total, label }: { counts: Record<Key, number>; total: number; label: string }) {
  if (!total) return <div className="h-2 rounded-full bg-line" aria-hidden="true" />;
  return (
    <div role="img" aria-label={label} className="flex h-2 gap-[3px]">
      {ORDER.flatMap((k) => Array.from({ length: counts[k] }, (_, i) => <span key={`${k}${i}`} className={`flex-1 rounded-full ${META[k].bar}`} />))}
    </div>
  );
}

function Kpi({ label, value, sub, icon }: { label: string; value: React.ReactNode; sub?: string; icon: Parameters<typeof Pixel>[0]["name"] }) {
  return (
    <div className="bg-canvas px-4 py-3">
      <div className="mono flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-muted"><Pixel name={icon} size={13} className="text-copper-ink" />{label}</div>
      <div className="mt-1 font-[family-name:var(--font-heading)] text-3xl font-semibold leading-none text-ink">{value}</div>
      {sub && <div className="mt-1 text-[12px] text-muted">{sub}</div>}
    </div>
  );
}

export function Overview({ runs, onOpen, onDelete }: { runs: RunSummary[]; onOpen: (id: string) => void; onDelete: (r: RunSummary) => void }) {
  const [scope, setScope] = useState<"all" | "live" | "simulation">("all");
  const shown = useMemo(() => runs.filter((r) => scope === "all" || r.mode === scope), [runs, scope]);

  const t = useMemo(() => {
    const started = shown.filter((r) => r.startedAt);
    const counts: Record<Key, number> = { CONFIRMED: 0, ESCALATED: 0, DECLINED: 0, NO_RESPONSE: 0, OPEN: 0 };
    let contacted = 0, replied = 0, confirmedPaise = 0, sent = 0, received = 0, attention = 0, exposure = 0;
    for (const r of started) {
      contacted += r.total; replied += r.replied; confirmedPaise += r.confirmedPaise; sent += r.emailsSent; received += r.repliesReceived;
      attention += r.needsAttention; exposure += r.maxExposurePaise;
      for (const k of ORDER) counts[k] += r.counts[k];
    }
    return { started: started.length, contacted, replied, confirmedPaise, sent, received, attention, exposure, counts };
  }, [shown]);

  const accounted = t.contacted - t.counts.OPEN;
  const rate = t.contacted ? Math.round((t.replied / t.contacted) * 100) : 0;

  return (
    <section aria-labelledby="overview-h" className="space-y-4" data-testid="overview">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h2 id="overview-h" className="font-[family-name:var(--font-heading)] text-3xl font-semibold">Campaign performance</h2>
          <p className="text-muted">Every campaign you have run, at a glance. Select one to see its creators, messages and decisions.</p>
        </div>
        <a href="#new-upload" className="btn btn-primary ml-auto">+ New campaign</a>
        <div role="group" aria-label="Show campaigns" className="flex overflow-hidden rounded-full border border-line-strong bg-canvas p-0.5">
          {(["all", "live", "simulation"] as const).map((s) => (
            <button key={s} aria-pressed={scope === s} onClick={() => setScope(s)}
              className={`mono rounded-full px-3.5 py-1 text-[11px] uppercase tracking-wide ${scope === s ? "bg-accent text-accent-ink" : "text-muted hover:text-ink"}`}>{s}</button>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-5">
          <Kpi icon="list" label="Campaigns" value={shown.length} sub={`${t.started} started`} />
          <Kpi icon="mail" label="Creators contacted" value={t.contacted} sub={`${t.sent} sent · ${t.received} replies`} />
          <Kpi icon="check" label="Confirmed" value={t.counts.CONFIRMED} sub={`${inr(t.confirmedPaise)} agreed`} />
          <Kpi icon="clock" label="Response rate" value={`${rate}%`} sub={`${t.replied} of ${t.contacted} replied`} />
          <Kpi icon="alert" label="Needs attention" value={t.attention + t.counts.ESCALATED} sub={`${t.counts.ESCALATED} escalated · ${t.attention} issues`} />
        </div>
        <div className="border-t border-line px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
            <span className="mono uppercase tracking-wide text-muted">All creators · {accounted} of {t.contacted} accounted for</span>
            <ul className="ml-auto flex flex-wrap gap-x-4 gap-y-1">
              {ORDER.map((k) => (
                <li key={k} className="flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${META[k].dot}`} />{META[k].label} <span className="mono">{t.counts[k]}</span></li>
              ))}
            </ul>
          </div>
          <OutcomeBar counts={t.counts} total={t.contacted} label={`Outcome mix: ${ORDER.map((k) => `${t.counts[k]} ${META[k].label.toLowerCase()}`).join(", ")}`} />
        </div>
      </div>

      {shown.length === 0 && <p className="card px-4 py-6 text-center text-muted">No {scope} campaigns yet.</p>}
      <ul className="grid gap-3 lg:grid-cols-2" data-testid="campaign-list">
        {shown.map((r) => {
          const done = r.total - r.counts.OPEN;
          const live = r.status === "running" || r.status === "finalizing";
          return (
            <li key={r.id} className="relative">
              <button onClick={() => onOpen(r.id)} data-testid="campaign-card" aria-label={`Open ${r.campaigns.join(", ")} campaign`}
                className={`card block w-full p-4 text-left transition-colors hover:border-accent hover:bg-blush ${r.canAct ? "pr-12" : ""}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-[family-name:var(--font-heading)] text-xl font-semibold leading-tight">{r.campaigns.join(", ") || "Campaign"}</h3>
                  <span className="mono rounded-full border border-line px-2.5 py-0.5 text-[11px] uppercase">{r.mode}</span>
                  <span className={`mono rounded-full border px-2.5 py-0.5 text-[11px] uppercase ${live ? "border-accent text-accent" : r.status === "completed" ? "border-ok text-ok" : "border-line text-muted"}`}>
                    {r.status === "uploaded" ? "Not started" : r.status.replace("_", " ")}
                  </span>
                  <span className="mono ml-auto text-[11px] text-muted">{when(r.startedAt ?? r.createdAt)}</span>
                </div>
                <div className="mt-0.5 text-[13px] text-muted">{r.products.join(", ")} · {r.total} creator{r.total === 1 ? "" : "s"}</div>
                <div className="mt-3"><OutcomeBar counts={r.counts} total={r.total} label={`${done} of ${r.total} creators accounted for`} /></div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                  {ORDER.filter((k) => r.counts[k] > 0).map((k) => (
                    <span key={k} className="flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${META[k].dot}`} />{r.counts[k]} {META[k].label.toLowerCase()}</span>
                  ))}
                </div>
                <dl className="mono mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 text-[12px]">
                  <div><dt className="text-[10px] uppercase text-muted">Agreed fees</dt><dd>{inr(r.confirmedPaise)}</dd></div>
                  <div><dt className="text-[10px] uppercase text-muted">Max exposure</dt><dd>{inr(r.maxExposurePaise)}</dd></div>
                  <div><dt className="text-[10px] uppercase text-muted">Mail</dt><dd>{r.emailsSent} out · {r.repliesReceived} in</dd></div>
                </dl>
                {r.needsAttention > 0 && <div className="mt-2 text-[12px] font-medium text-warn">{r.needsAttention} item{r.needsAttention === 1 ? "" : "s"} need attention</div>}
              </button>
              {r.canAct && (
                <button type="button" data-testid="delete-card" aria-label={`Delete ${r.campaigns.join(", ") || "campaign"} campaign`} onClick={() => onDelete(r)}
                  className="absolute right-3 top-3 rounded-lg p-2 text-muted hover:bg-section hover:text-bad"><Pixel name="trash" size={16} /></button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
