"use client";
import { useRef, useState } from "react";

export type Outcome = "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "ESCALATED";

export const inr = (paise: number | null | undefined) =>
  paise == null ? "-" : `₹${(paise / 100).toLocaleString("en-IN")}`;

/** Small pixel icons: 8x8 grids rendered as crisp SVG rects. */
const GLYPHS: Record<string, string[]> = {
  leaf: ["..XXX...", ".XXXXX..", "XXXXXXX.", "XXXXXXXX", ".XXXXXX.", "..XXX.X.", "...X.X..", "..X....."],
  check: ["........", ".......X", "......XX", "X....XX.", "XX..XX..", ".XXXX...", "..XX....", "........"],
  cross: ["X......X", ".X....X.", "..X..X..", "...XX...", "...XX...", "..X..X..", ".X....X.", "X......X"],
  clock: ["..XXXX..", ".X....X.", "X..X...X", "X..X...X", "X..XXX.X", "X......X", ".X....X.", "..XXXX.."],
  flag: ["XXXXXX..", "XXXXXXX.", "XXXXXX..", "X.......", "X.......", "X.......", "X.......", "X......."],
  alert: ["...XX...", "...XX...", "..XXXX..", "..XXXX..", ".XXXXXX.", ".XXXXXX.", "XXXXXXXX", "...XX..."],
  mail: ["XXXXXXXX", "XX....XX", "X.X..X.X", "X..XX..X", "X......X", "X......X", "X......X", "XXXXXXXX"],
  dot: ["........", "........", "..XXXX..", ".XXXXXX.", ".XXXXXX.", "..XXXX..", "........", "........"],
  up: ["...XX...", "..XXXX..", ".XXXXXX.", "...XX...", "...XX...", "...XX...", "XXXXXXXX", "XXXXXXXX"],
  shield: ["XXXXXXXX", "X.XXXX.X", "X.XXXX.X", "X.XXXX.X", ".XXXXXX.", "..XXXX..", "...XX...", "........"],
  list: ["XX.XXXXX", "........", "XX.XXXXX", "........", "XX.XXXXX", "........", "XX.XXXXX", "........"],
  play: ["X.......", "XX......", "XXX.....", "XXXX....", "XXXX....", "XXX.....", "XX......", "X......."],
  lock: ["..XXXX..", ".X....X.", ".X....X.", "XXXXXXXX", "XXXXXXXX", "XXX..XXX", "XXXXXXXX", "XXXXXXXX"],
  cloud: ["........", "...XXX..", ".XXXXXX.", "XXXXXXXX", "XXXXXXXX", ".XXXXXX.", "........", "........"],
};

export function Pixel({ name, size = 14, className = "" }: { name: keyof typeof GLYPHS; size?: number; className?: string }) {
  const g = GLYPHS[name];
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" aria-hidden="true" shapeRendering="crispEdges" className={className} fill="currentColor">
      {g.flatMap((row, y) => [...row].map((c, x) => (c === "X" ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" /> : null)))}
    </svg>
  );
}

const OUTCOME_STYLE: Record<Outcome | "OPEN", { label: string; cls: string; icon: keyof typeof GLYPHS }> = {
  CONFIRMED: { label: "Confirmed", cls: "text-ok border-ok", icon: "check" },
  DECLINED: { label: "Declined", cls: "text-bad border-bad", icon: "cross" },
  NO_RESPONSE: { label: "No response", cls: "text-muted border-line", icon: "clock" },
  ESCALATED: { label: "Escalated", cls: "text-warn border-warn", icon: "flag" },
  OPEN: { label: "In progress", cls: "text-accent border-accent", icon: "dot" },
};
export const OUTCOME_LABEL = (o: Outcome | "OPEN") => OUTCOME_STYLE[o].label;

/** Colour is always paired with a label and icon. */
export function OutcomeBadge({ outcome }: { outcome: Outcome | null }) {
  const s = OUTCOME_STYLE[outcome ?? "OPEN"];
  return (
    <span className={`mono inline-flex items-center gap-1.5 border px-1.5 py-0.5 text-[11px] uppercase tracking-wide ${s.cls}`}>
      <Pixel name={s.icon} size={10} />
      {s.label}
    </span>
  );
}

/** Segmented progress: each segment is one unit. */
export function Segments({ total, filled, label, tone = "accent" }: { total: number; filled: number; label: string; tone?: "accent" | "ok" | "warn" }) {
  const color = tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : "bg-accent";
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={filled} className="flex gap-[2px]">
      {Array.from({ length: total }, (_, i) => <span key={i} className={`h-2 flex-1 ${i < filled ? color : "bg-line"}`} />)}
    </div>
  );
}

/** Prevents duplicate submissions: disabled and labelled while the action is in flight. */
export function ActionButton({ onAction, children, pendingLabel = "Working…", primary, disabled, className = "", title }: {
  onAction: () => Promise<void> | void; children: React.ReactNode; pendingLabel?: string; primary?: boolean; disabled?: boolean; className?: string; title?: string;
}) {
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  return (
    <button type="button" title={title} className={`btn ${primary ? "btn-primary" : ""} ${className}`} disabled={disabled || pending} aria-busy={pending}
      onClick={async () => {
        if (lock.current) return;
        lock.current = true; setPending(true);
        try { await onAction(); } finally { lock.current = false; setPending(false); }
      }}>
      {pending ? pendingLabel : children}
    </button>
  );
}

export function Banner({ tone, title, children, id }: { tone: "info" | "warn" | "bad" | "ok"; title: string; children?: React.ReactNode; id?: string }) {
  const cls = tone === "bad" ? "border-bad text-bad" : tone === "warn" ? "border-warn text-warn" : tone === "ok" ? "border-ok text-ok" : "border-accent text-accent";
  return (
    <div id={id} role={tone === "bad" || tone === "warn" ? "alert" : "status"} className={`card border-l-4 ${cls} px-3 py-2`}>
      <div className="font-semibold">{title}</div>
      {children && <div className="text-ink mt-0.5">{children}</div>}
    </div>
  );
}
