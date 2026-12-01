import type { InvRow, RunDetail } from "./types";
import { OutcomeBadge, Pixel, Segments } from "./ui";

const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "Queued", cls: "text-muted border-line" },
  sending: { label: "Sending", cls: "text-accent border-accent" },
  sent: { label: "Sent", cls: "text-ok border-ok" },
  uncertain: { label: "Delivery unconfirmed", cls: "text-warn border-warn" },
  failed: { label: "Failed", cls: "text-bad border-bad" },
  quota_blocked: { label: "Queued, daily limit", cls: "text-warn border-warn" },
  cancelled: { label: "Cancelled", cls: "text-muted border-line" },
  received: { label: "Received", cls: "text-accent border-accent" },
};
const KIND: Record<string, string> = { creator: "Creator", escalation: "Escalation", summary: "Summary", error_report: "Error report" };

/** Where each person is, in plain words and four steps: emailed, replied, decided, manager informed. */
function progress(i: InvRow, d: RunDetail) {
  const sent = i.stage !== "INITIAL_PENDING" && i.stage !== "SUPPRESSED";
  const replied = i.messages.some((m) => m.direction === "inbound");
  const decided = !!i.outcome;
  const informed = d.outbox.some((o) => o.status === "sent" && (o.purpose === "summary" ? true : o.purpose === "escalation" && o.invitationId === i.id)) && decided;
  const filled = [sent, replied, decided, informed].filter(Boolean).length;
  const now = !sent ? "Waiting to be emailed" : i.outcome ? "Decision recorded" : replied ? "Negotiating" : i.stage === "REMINDED" ? "Reminder sent, awaiting reply" : "Email sent, awaiting reply";
  return { filled, now };
}

export function MailActivity({ d, onSelect }: { d: RunDetail; onSelect: (id: string) => void }) {
  const byInv = new Map(d.invitations.map((i) => [i.id, i]));
  const rows = [
    ...d.outbox.map((o) => ({ key: o.id, at: o.at, dir: "Out", to: o.to, kind: KIND[o.purpose] ?? o.purpose, subject: o.subject, status: o.status, note: o.lastError, inv: o.invitationId })),
    ...d.invitations.flatMap((i) => i.messages.filter((m) => m.direction === "inbound").map((m) => ({
      key: m.id, at: m.at, dir: "In", to: i.creatorEmail, kind: "Reply", subject: m.subject, status: "received", note: null as string | null, inv: i.id }))),
  ].sort((a, b) => +new Date(b.at) - +new Date(a.at));
  const sentCount = d.outbox.filter((o) => o.status === "sent").length;

  return (
    <section className="card" aria-labelledby="mail-h" data-testid="mail-activity">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-section px-4 py-2.5">
        <Pixel name="mail" size={19} className="text-accent" />
        <h3 id="mail-h" className="font-[family-name:var(--font-heading)] text-xl font-semibold">Mail activity</h3>
        <span className="mono ml-auto text-[11px] uppercase text-muted">{sentCount} sent · {rows.filter((r) => r.dir === "In").length} received</span>
      </div>

      <ul className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Progress by person">
        {d.invitations.map((i) => {
          const p = progress(i, d);
          return (
            <li key={i.id} className="rounded-xl border border-line bg-canvas p-4">
              <button className="w-full text-left" onClick={() => onSelect(i.id)} aria-label={`Progress for ${i.inviteId}, open details`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{i.creatorName}</div>
                    <div className="mono truncate text-[11px] text-muted">{i.creatorEmail}</div>
                  </div>
                  <OutcomeBadge outcome={i.outcome} />
                </div>
                <div className="mt-3"><Segments total={4} filled={p.filled} label={`${i.creatorName} progress`} tone="ok" /></div>
                <div className="mono mt-1.5 flex justify-between text-[10px] uppercase text-muted"><span>Emailed</span><span>Replied</span><span>Decided</span><span>Reported</span></div>
                <div className="mt-2 text-muted">{p.now}</div>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="max-h-[360px] overflow-auto border-t border-line">
        <table className="w-full text-left" data-testid="mail-log">
          <caption className="sr-only">Every email sent and received, newest first</caption>
          <thead className="sticky top-0"><tr>{["Time", "", "Person", "Type", "Subject", "Status"].map((h, k) => (
            <th key={k} scope="col" className="mono bg-section px-3 py-2 text-[11px] uppercase text-muted">{h}</th>))}</tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted">No mail yet. Emails appear here as soon as they are queued.</td></tr>}
            {rows.map((r) => {
              const s = STATUS[r.status] ?? STATUS.pending;
              const inv = r.inv ? byInv.get(r.inv) : null;
              return (
                <tr key={r.key} className="border-t border-line align-top">
                  <td className="mono whitespace-nowrap px-3 py-2 text-[12px]">{new Date(r.at).toLocaleTimeString()}</td>
                  <td className="px-1 py-2 text-muted" title={r.dir === "Out" ? "Sent by Glowleaf" : "Received from creator"}><Pixel name={r.dir === "Out" ? "up" : "mail"} size={14} /></td>
                  <td className="px-3 py-2"><div className="font-medium">{inv?.creatorName ?? (r.kind === "Summary" || r.kind === "Escalation" ? "Manager" : "-")}</div><div className="mono text-[11px] text-muted">{r.to}</div></td>
                  <td className="px-3 py-2">{r.kind}</td>
                  <td className="px-3 py-2">{r.subject}{r.note && <div className="text-[12px] text-bad">{r.note}</div>}</td>
                  <td className="px-3 py-2"><span className={`mono inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] uppercase ${s.cls}`}>{s.label}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
