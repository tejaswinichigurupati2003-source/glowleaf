import { getDb } from "@/lib/db/client";
import { gmailStatus } from "@/lib/server/runtime";
import { readiness } from "@/lib/config/readiness";

export const dynamic = "force-dynamic";
export const metadata = { title: "Owner setup · Glowleaf", robots: { index: false } };

const ERRORS: Record<string, string> = {
  not_configured: "Gmail OAuth or the setup secret is not configured on the server.",
  denied: "The setup secret was not accepted.",
  bad_state: "The authorization response could not be verified. Start again.",
  expired: "The authorization request expired. Start again.",
  no_refresh_token: "Google did not return a refresh token. Remove the app's access in your Google account and retry.",
  wrong_mailbox: "The signed-in mailbox does not match the expected sender. Nothing was stored.",
  excess_scope: "Broader access than send and read was granted. Nothing was stored.",
  exchange_failed: "The authorization could not be completed. Check the OAuth client and redirect URI.",
};

/** Owner-only setup. Shows readiness by integration name; never values or mailbox addresses. */
export default async function Owner({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string }> }) {
  const sp = await searchParams;
  let gmail = "unknown";
  try { gmail = (await gmailStatus(await getDb())).state; } catch { gmail = "database unavailable"; }
  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="font-[family-name:var(--font-heading)] text-4xl font-semibold">Owner setup</h1>
      {sp.connected && <p role="status" className="card border-l-4 border-ok px-3 py-2">Gmail connected.</p>}
      {sp.error && <p role="alert" className="card border-l-4 border-bad px-3 py-2">{ERRORS[sp.error] ?? "Setup failed."}</p>}
      <section className="card">
        <div className="border-b border-line bg-section px-4 py-2 font-semibold">Integration readiness</div>
        <ul>
          {readiness().map((r) => (
            <li key={r.integration} className="flex justify-between border-t border-line px-4 py-2 first:border-t-0">
              <span className="capitalize">{r.integration}</span>
              <span className={`mono text-[12px] uppercase ${r.ready ? "text-ok" : "text-warn"}`}>{r.ready ? "Ready" : `Missing: ${r.missing.join(", ")}`}</span>
            </li>
          ))}
          <li className="flex justify-between border-t border-line px-4 py-2"><span>Gmail connection</span><span className="mono text-[12px] uppercase">{gmail.replace("_", " ")}</span></li>
        </ul>
      </section>
      <section className="card p-4">
        <h2 className="font-semibold">Connect Gmail</h2>
        <p className="text-muted">Requests send and read-only access. Requires the owner setup secret.</p>
        <form method="post" action="/api/owner/gmail/connect" className="mt-3 flex gap-2">
          <input name="secret" type="password" autoComplete="off" aria-label="Owner setup secret" className="input" required />
          <button className="btn btn-primary" type="submit">Connect</button>
        </form>
      </section>
    </main>
  );
}
