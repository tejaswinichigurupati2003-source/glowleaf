import { describe, it, expect, beforeAll, vi } from "vitest";
import { NextRequest } from "next/server";
import ExcelJS from "exceljs";

// With live available there is no simulation: placeholder addresses get a clear error, whatever mode the caller names.
vi.mock("@/lib/server/liveStart", async (orig) => ({ ...(await orig<typeof import("@/lib/server/liveStart")>()), liveReady: async () => true }));
// The upload endpoint's contract for scripts and graders, run against the real route on an embedded database.
let POST: (req: NextRequest) => Promise<Response>;
beforeAll(async () => {
  process.env.DATABASE_URL = ""; process.env.GLOWLEAF_LOCAL_DB = "1"; process.env.GLOWLEAF_LOCAL_DB_DIR = "memory://";
  ({ POST } = await import("../src/app/api/runs/route"));
});

async function template(): Promise<Blob> { // the brief's template: one creator, one invitation, placeholder example.com addresses
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Creators").addRows([["creator_id", "name", "email", "niche", "standard_fee", "max_fee"], ["C001", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000]]);
  wb.addWorksheet("Invitations").addRows([["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"], ["INV-001", "C001", "Glow Serum Launch", "1 Reel and 2 Stories", "2026-12-15", "manager@example.com"]]);
  return new Blob([await wb.xlsx.writeBuffer()]);
}
const call = async (file: Blob | null, fields: Record<string, string> = {}, name = "t.xlsx") => {
  const f = new FormData();
  if (file) f.set("file", file, name);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  const r = await POST(new NextRequest("https://app.example/api/runs", { method: "POST", body: f }));
  return { status: r.status, body: await r.json() };
};

describe("no simulation while live is available", () => {
  it("refuses placeholder-only uploads with a clear error and creates no run", async () => {
    const r = await call(await template());
    expect(r.status).toBe(422);
    expect(r.body.errors.some((e: { message: string }) => e.message.startsWith("Placeholder address"))).toBe(true);
    expect(r.body.fellBackToSimulation).toBeUndefined();
  });
  it("ignores a simulation mode field: the upload is still treated as live", async () => {
    const r = await call(await template(), { mode: "simulation" });
    expect(r.status).toBe(422); // live validation applied, so the placeholder addresses are refused
  });
});

describe("script-friendly upload contract", () => {
  it("accepts any file field name, exposes the same POST at /api/upload, and reports ok and creator_emails_sent", async () => {
    const f = new FormData(); f.set("workbook", await template(), "roster.xlsx");
    const { POST: viaAlias } = await import("../src/app/api/upload/route");
    const r = await viaAlias(new NextRequest("https://app.example/api/upload", { method: "POST", body: f }));
    const body = await r.json();
    expect(r.status).toBe(422); // read the file (so not missing_file) and refused the placeholder addresses
    expect(body.error).toBe("invalid_workbook");
    expect(body.ok).toBe(false);
    expect(body.creator_emails_sent).toBe(0);
  });
});
