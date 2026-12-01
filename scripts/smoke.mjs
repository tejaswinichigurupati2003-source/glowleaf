// Local API smoke test against a running server: node scripts/smoke.mjs http://localhost:3100
import ExcelJS from "exceljs";

const base = process.argv[2] ?? "http://localhost:3100";
const H = { Origin: base };

async function workbook() {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Creators").addRows([
    ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"],
    ["C001", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000],
    ["C002", "Arjun Mehta", "arjun@example.com", "Skincare", 8000, 9000],
  ]);
  wb.addWorksheet("Invitations").addRows([
    ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"],
    ["INV-001", "C001", "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", "manager@example.com"],
    ["INV-002", "C002", "Glow Serum Launch", "1 Reel", "2026-12-15", "manager@example.com"],
  ]);
  return new Blob([await wb.xlsx.writeBuffer()]);
}
const upload = async (cookie, extra = {}) => {
  const f = new FormData();
  f.set("file", await workbook(), "t.xlsx");
  f.set("fallbackEmail", "owner@brand.in");
  f.set("mode", "simulation");
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  return fetch(`${base}/api/runs`, { method: "POST", body: f, headers: { ...H, ...(cookie ? { Cookie: cookie } : {}) } });
};
const ck = (r) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const check = (n, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${n} ${extra}`); if (!ok) process.exitCode = 1; };

let r = await upload(null);
let j = await r.json();
check("needs product name", j.status === "needs_products" && j.campaigns[0] === "Glow Serum Launch");
r = await upload(null, { products: JSON.stringify({ "Glow Serum Launch": "Glow Serum" }) });
const cookie = ck(r);
j = await r.json();
check("preview created, nothing sent", r.status === 201 && j.detail.run.status === "uploaded" && j.detail.outbox.length === 0);
check("max exposure", j.detail.maxExposurePaise === 2_300_000);
const id = j.runId;

const post = (path, body, c = cookie, o = H) => fetch(`${base}${path}`, { method: "POST", headers: { ...o, "Content-Type": "application/json", Cookie: c }, body: JSON.stringify(body ?? {}) });
check("bad origin rejected", (await post(`/api/runs/${id}/start`, {}, cookie, { Origin: "https://evil.example" })).status === 403);
const other = await upload(null, { products: JSON.stringify({ "Glow Serum Launch": "X" }) });
const otherCookie = ck(other);
check("foreign visitor cannot read run", (await fetch(`${base}/api/runs/${id}`, { headers: { Cookie: otherCookie } })).status === 404);
check("no cookie cannot read run", (await fetch(`${base}/api/runs/${id}`)).status === 404);

j = await (await post(`/api/runs/${id}/start`)).json();
check("simulation started, 2 outreach sent", j.run.status === "running" && j.outbox.filter((o) => o.status === "sent").length === 2);
j = await (await post(`/api/runs/${id}/sim`, { action: "reply", inviteId: "INV-001", text: "Yes, I accept ₹10,000 for the stated deliverables." })).json();
check("INV-001 confirmed", j.invitations.find((i) => i.inviteId === "INV-001").outcome === "CONFIRMED");
j = await (await post(`/api/runs/${id}/sim`, { action: "reply", inviteId: "INV-002", text: "₹12,000 works, provided it includes exclusivity." })).json();
check("INV-002 escalated", j.invitations.find((i) => i.inviteId === "INV-002").outcome === "ESCALATED");
j = await (await post(`/api/runs/${id}/sim`, { action: "advance", minutes: 125 })).json();
check("run completed with summary", j.run.status === "completed" && j.outbox.some((o) => o.purpose === "summary" && o.status === "sent"));
r = await post(`/api/runs/${id}/start`, {}, cookie);
check("duplicate start is a no-op", r.status === 200);
const live = await upload(cookie, { mode: "live", products: JSON.stringify({ "Glow Serum Launch": "X" }) });
check("live upload rejects placeholder addresses", live.status === 422);
