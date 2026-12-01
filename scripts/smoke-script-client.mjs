// Acts like an automated grader: a plain HTTP client with no browser, no Origin header and no product name.
// Usage: node scripts/smoke-script-client.mjs https://your-deployment.example
import ExcelJS from "exceljs";

const base = process.argv[2] ?? "http://localhost:3100";
let failed = false;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); if (!ok) failed = true; };

async function workbook() {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Creators").addRows([
    ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"],
    ["C001", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000],
    ["C002", "Arjun Mehta", "arjun.mehta@example.com", "Skincare", 8000, 9000],
  ]);
  wb.addWorksheet("Invitations").addRows([
    ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"],
    ["INV-001", "C001", "Glow Serum Launch", "1 Reel and 2 Stories", "2027-01-15", "manager@example.com"],
    ["INV-002", "C002", "Glow Serum Launch", "1 Reel", "2027-01-15", "manager@example.com"],
  ]);
  return new Blob([await wb.xlsx.writeBuffer()]);
}

// 1. Upload the workbook only. No Origin header, no product name.
const form = new FormData();
form.set("file", await workbook(), "input.xlsx");
form.set("fallbackEmail", "grader@brand.in");
form.set("mode", "simulation");
const up = await fetch(`${base}/api/runs`, { method: "POST", body: form });
const upJson = await up.json();
check("upload without Origin or product name is accepted", up.status === 201 && upJson.productDefaulted === true, `HTTP ${up.status}`);
const cookie = up.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body ?? {}) });

// 2. Start, scripted reply, advance the simulated clock to the end of the window.
await post(`/api/runs/${upJson.runId}/start`);
await post(`/api/runs/${upJson.runId}/sim`, { action: "reply", inviteId: "INV-001", text: "Yes, I accept ₹10,000 for the stated deliverables." });
const done = await (await post(`/api/runs/${upJson.runId}/sim`, { action: "advance", minutes: 125 })).json();
check("run completes", done.run?.status === "completed", done.run?.status);
check("report lines use the brief's format", done.reportLines?.includes("INV-001 | CONFIRMED | 10000") && done.reportLines?.includes("INV-002 | NO_RESPONSE | -"), JSON.stringify(done.reportLines));

// 3. Exceptions: bad input must give a clear error, not a crash.
const bad = async (label, file, expected) => {
  const f = new FormData();
  f.set("file", file, label); f.set("fallbackEmail", "grader@brand.in"); f.set("mode", "simulation");
  const r = await fetch(`${base}/api/runs`, { method: "POST", body: f });
  check(`${label} -> HTTP ${expected} with a message`, r.status === expected && !!(await r.json()).error, `HTTP ${r.status}`);
};
await bad("not-a-workbook.xlsx", new Blob(["this is not a spreadsheet"]), 422);
await bad("empty.xlsx", new Blob([]), 422);
await bad("notes.txt", new Blob(["hello"]), 415);
const wrong = new ExcelJS.Workbook(); wrong.addWorksheet("Sheet1").addRow(["x"]);
await bad("missing-sheets.xlsx", new Blob([await wrong.xlsx.writeBuffer()]), 422);
check("home page is public", (await fetch(base)).status === 200);

process.exit(failed ? 1 : 0);
