// Read-only watcher for live runs. Prints one line whenever something changes; used while testing live.
// Usage: node scripts/watch-runs.mjs [--once]
import { config } from "dotenv";
import { Pool } from "@neondatabase/serverless";
config({ path: ".env.local", quiet: true });

// A fresh short-lived connection per check: idle serverless connections get dropped, which must not kill the watcher.
const query = async (sql) => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  pool.on("error", () => {});
  try { return await pool.query(sql); } finally { await pool.end().catch(() => {}); }
};
const mask = (e) => e.replace(/^(.{3}).*@/, "$1***@");
const SQL = `
  select r.id as run, r.status, i.invite_id, i.creator_email, i.outcome, i.stage, i.state->>'offerPaise' as offer,
    (select count(*) from messages m where m.invitation_id = i.id and m.direction = 'inbound') as inbound,
    (select count(*) from messages m where m.invitation_id = i.id and m.direction = 'inbound' and m.processed_at is null) as unprocessed,
    (select count(*) from outbox o where o.invitation_id = i.id and o.status = 'sent') as sent,
    (select count(*) from outbox o where o.run_id = r.id and o.status in ('failed','uncertain','quota_blocked')) as stuck,
    (select count(*) from failures f where f.run_id = r.id and f.resolved_at is null) as open_failures,
    (select string_agg(kind, ',' order by received_at) from messages m where m.invitation_id = i.id) as kinds
  from runs r join invitations i on i.run_id = r.id
  where r.mode = 'live' and r.status in ('running','finalizing','completed') and r.created_at > now() - interval '1 day'
  order by r.created_at, i.invite_id`;

let last = "";
async function tick() {
  const { rows } = await query(SQL);
  const snap = rows.map((x) =>
    `run ${x.run.slice(0, 6)} ${x.status} | ${x.invite_id} ${mask(x.creator_email)} | outcome=${x.outcome ?? "open"} stage=${x.stage} offer=₹${Number(x.offer) / 100} | in=${x.inbound} (unprocessed ${x.unprocessed}) sent=${x.sent} stuck=${x.stuck} failures=${x.open_failures} | ${x.kinds}`);
  const text = snap.join("\n");
  if (text !== last) { console.log(`[${new Date().toISOString().slice(11, 19)}Z]\n${text}`); last = text; }
}
await tick().catch((e) => console.log("watch error:", e.message));
if (process.argv.includes("--once")) process.exit(0);
setInterval(() => tick().catch((e) => console.log("watch error:", e.message)), 15000);
