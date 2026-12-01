"use client";
import { useRef, useState } from "react";

export type Outcome = "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "ESCALATED";

export const inr = (paise: number | null | undefined) =>
  paise == null ? "-" : `₹${(paise / 100).toLocaleString("en-IN")}`;

/** Fine line icons on a 24px grid. Kept under the name Pixel so existing call sites are unchanged. */
const ICONS = {
  leaf: <><path d="M5 19c0-8 5-13 14-14 0 9-5 14-13 14" /><path d="M5 19c3-4 6-7 10-9" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  cross: <path d="M6 6l12 12M18 6L6 18" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  flag: <><path d="M6 20V4" /><path d="M6 5h11l-2 4 2 4H6" /></>,
  alert: <><path d="M12 4l9 16H3L12 4z" /><path d="M12 10v4M12 17v.01" /></>,
  mail: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="M4 7l8 6 8-6" /></>,
  dot: <circle cx="12" cy="12" r="4" fill="currentColor" />,
  up: <path d="M12 19V6M6.5 11.5L12 6l5.5 5.5" />,
  shield: <path d="M12 3.5l7 2.5v5.5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-2.5z" />,
  list: <path d="M9 7h10M9 12h10M9 17h10M5 7h.01M5 12h.01M5 17h.01" />,
  play: <path d="M8 5.5v13l10-6.5-10-6.5z" />,
  lock: <><rect x="5.5" y="10.5" width="13" height="9" rx="2" /><path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5" /></>,
  trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 11v5M14 11v5" />,
  cloud: <path d="M7 18a4 4 0 010-8 5.5 5.5 0 0110.5 1.5A3.3 3.3 0 0117 18H7z" />,
} as const;

export function Pixel({ name, size = 14, className = "" }: { name: keyof typeof ICONS; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={className} fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name]}
    </svg>
  );
}

const OUTCOME_STYLE: Record<Outcome | "OPEN", { label: string; cls: string; icon: keyof typeof ICONS }> = {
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
    <span className={`mono inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] uppercase tracking-wide ${s.cls}`}>
      <Pixel name={s.icon} size={11} />
      {s.label}
    </span>
  );
}

/** Segmented progress: each segment is one unit. */
export function Segments({ total, filled, label, tone = "accent" }: { total: number; filled: number; label: string; tone?: "accent" | "ok" | "warn" }) {
  const color = tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : "bg-copper";
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={filled} className="flex gap-[3px]">
      {Array.from({ length: total }, (_, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < filled ? color : "bg-line"}`} />)}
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
    <div id={id} role={tone === "bad" || tone === "warn" ? "alert" : "status"} className={`card border-l-4 ${cls} px-4 py-2.5`}>
      <div className="font-semibold">{title}</div>
      {children && <div className="mt-0.5 text-ink">{children}</div>}
    </div>
  );
}
