import { describe, it, expect, beforeAll, vi } from "vitest";
import { NextRequest } from "next/server";
import ExcelJS from "exceljs";

// With live available, a script that names no mode and sends placeholder addresses falls back to a simulation.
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

describe("placeholder fallback for scripts when live is available", () => {
  it("returns a simulation instead of an error", async () => {
    const r = await call(await template());
    expect(r.status).toBe(201);
    expect(r.body.fellBackToSimulation).toBe(true);
    expect(r.body.message).toContain("nothing was sent");
    expect(r.body.detail.run.mode).toBe("simulation");
  });
  it("still refuses placeholders when live is asked for explicitly", async () => {
    const r = await call(await template(), { mode: "live", fallbackEmail: "me@brand.in", products: JSON.stringify({ "Glow Serum Launch": "Glow Serum" }) });
    expect(r.status).toBe(422);
  });
});
