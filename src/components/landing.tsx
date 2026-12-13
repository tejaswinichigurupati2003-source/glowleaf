import { Pixel } from "./ui";
import { REMINDER_AFTER_MIN, WINDOW_MIN } from "@/lib/domain/run";

const STEPS = [
  { icon: "up", title: "Upload", text: "Drop in your creator workbook. Every row is validated before anything can be sent." },
  { icon: "list", title: "Preview", text: "Review recipients, terms, offers and your maximum fee exposure. Nothing has gone out." },
  { icon: "play", title: "Start", text: "Run a safe simulation, or start live outreach once Gmail is connected." },
  { icon: "check", title: "Review", text: "Every creator ends confirmed, declined, escalated or no response, with the evidence." },
] as const;

const GUARDRAILS = [
  { icon: "shield", title: "Fee caps enforced", text: "Offers start at the standard fee. Nothing above the approved maximum is ever agreed, whatever a creator says." },
  { icon: "flag", title: "Manager keeps the hard calls", text: "Exclusivity, ad usage and changed terms are never agreed or refused. They are escalated with the exact question." },
  { icon: "clock", title: "Reply window", text: `One reminder at ${REMINDER_AFTER_MIN} minutes for silent creators. At ${WINDOW_MIN}, every invitation is accounted for.` },
  { icon: "lock", title: "Opt-outs are permanent", text: "A creator who asks to stop is suppressed at once, across uploads, with no further email." },
  { icon: "cloud", title: "Keeps running without you", text: "Waiting is durable, not a browser timer. Close the tab and the run continues." },
  { icon: "list", title: "Full evidence trail", text: "Each decision stores the creator's words, the interpretation and the action taken." },
] as const;

export function Hero({ compact = false }: { compact?: boolean }) {
  return (
    <section className="card" aria-labelledby="hero-h">
      <div className={`grid-accent border-b border-line px-5 sm:px-8 ${compact ? "py-5 sm:py-6" : "py-6 sm:py-8"}`}>
        <div className="mono mb-4 inline-flex items-center gap-2.5 rounded-full border border-line bg-canvas py-1 pl-1.5 pr-3.5 text-[11px] uppercase tracking-wide text-muted">
          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-blush"><span className="h-1.5 w-1.5 rounded-full bg-copper" /></span>
          Creator collaboration operations
        </div>
        <h1 id="hero-h" className={`max-w-3xl font-[family-name:var(--font-heading)] font-semibold leading-[1.02] ${compact ? "text-3xl sm:text-4xl" : "text-5xl sm:text-6xl"}`}>
          Lock every creator deal in <span className="text-copper-deep">two hours</span>, not nine days.
        </h1>
        <p className={`max-w-2xl text-muted ${compact ? "mt-2 text-base" : "mt-4 text-lg"}`}>
          Upload your roster. Glowleaf negotiates fees within the limits you approved, escalates what needs a human, and reports back once with every creator accounted for.
        </p>
      </div>
      {!compact && <dl className="grid grid-cols-1 divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {[
          ["2 h", "From upload to every creator accounted for"],
          ["3", "Automated negotiation replies at most per creator"],
          ["0", "Fees agreed above an approved maximum"],
        ].map(([n, label]) => (
          <div key={n} className="flex items-baseline gap-3 px-5 py-3 sm:px-8">
            <dt className="whitespace-nowrap font-[family-name:var(--font-heading)] text-4xl font-semibold text-copper-ink">{n}</dt>
            <dd className="text-muted">{label}</dd>
          </div>
        ))}
      </dl>}
    </section>
  );
}

export function HowItWorks() {
  return (
    <section aria-labelledby="how-h" className="card">
      <div className="border-b border-line bg-section px-4 py-2.5">
        <h2 id="how-h" className="font-[family-name:var(--font-heading)] text-xl font-semibold">How it works</h2>
      </div>
      <ol className="grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="bg-canvas p-4">
            <div className="mb-2 flex items-center gap-2">
              <span className="mono text-[12px] font-medium text-copper-ink">0{i + 1}</span>
              <Pixel name={s.icon} size={19} className="text-accent" />
              <span className="font-[family-name:var(--font-heading)] text-xl font-semibold">{s.title}</span>
            </div>
            <p className="text-muted">{s.text}</p>
            <div className="mt-3 flex gap-[2px]" aria-hidden="true">
              {STEPS.map((_, j) => <span key={j} className={`h-1 flex-1 rounded-full ${j <= i ? "bg-copper" : "bg-line"}`} />)}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Guardrails() {
  return (
    <section aria-labelledby="guard-h" className="card">
      <div className="border-b border-line bg-section px-4 py-2.5">
        <h2 id="guard-h" className="font-[family-name:var(--font-heading)] text-xl font-semibold">Built-in guardrails</h2>
      </div>
      <ul className="grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-3">
        {GUARDRAILS.map((g) => (
          <li key={g.title} className="bg-canvas p-4">
            <div className="mb-1 flex items-center gap-2">
              <Pixel name={g.icon} size={19} className="text-accent" />
              <h3 className="font-[family-name:var(--font-heading)] text-xl font-semibold">{g.title}</h3>
            </div>
            <p className="text-muted">{g.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

const SHEETS = [
  { name: "Creators", cols: ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] },
  { name: "Invitations", cols: ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] },
] as const;

export function FormatGuide() {
  return (
    <aside className="card h-fit" aria-labelledby="fmt-h">
      <div className="border-b border-line bg-section px-4 py-2.5">
        <h2 id="fmt-h" className="font-[family-name:var(--font-heading)] text-xl font-semibold">Workbook format</h2>
      </div>
      <div className="space-y-4 p-4">
        {SHEETS.map((s) => (
          <div key={s.name}>
            <div className="mono mb-1.5 text-[11px] uppercase text-muted">Sheet · {s.name}</div>
            <div className="flex flex-wrap gap-1.5">
              {s.cols.map((c) => <span key={c} className="mono rounded-md border border-line bg-section px-2 py-0.5 text-[12px]">{c}</span>)}
            </div>
          </div>
        ))}
        <ul className="space-y-1 text-muted">
          <li>Fees in rupees. Dates as Excel dates or <span className="mono text-ink">yyyy-mm-dd</span>.</li>
          <li>Literal values only: formulas are rejected.</li>
          <li>Up to 15 invitations per upload.</li>
        </ul>
        <div className="border-t border-line pt-3">
          <div className="mono mb-1.5 text-[11px] uppercase text-muted">The report your manager receives</div>
          <pre className="mono rounded-xl border border-line bg-section p-3 text-[12px] leading-relaxed">{`INV-001 | CONFIRMED | 12000
INV-002 | DECLINED | -
INV-003 | NO_RESPONSE | -
INV-004 | ESCALATED | -`}</pre>
        </div>
      </div>
    </aside>
  );
}
