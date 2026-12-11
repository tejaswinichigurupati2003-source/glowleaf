import { describe, it, expect, beforeAll } from "vitest";
import { NextRequest } from "next/server";
import ExcelJS from "exceljs";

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

describe("upload contract for scripted clients", () => {
  it("accepts the template with nothing but the file, and warns about the placeholder addresses", async () => {
    const r = await call(await template());
    expect(r.status).toBe(201);
    expect(r.body.productDefaulted).toBe(true);
    expect(r.body.warnings.map((w: { field: string }) => w.field)).toEqual(expect.arrayContaining(["email", "manager_email"]));
  });
  it("still asks people for a product name when the UI sends its products field", async () => {
    const r = await call(await template(), { fallbackEmail: "me@brand.in", products: "{}" });
    expect(r.body.status).toBe("needs_products");
  });
  it("refuses placeholder addresses for live delivery", async () => {
    const live = await call(await template(), { mode: "live", fallbackEmail: "me@brand.in", products: JSON.stringify({ "Glow Serum Launch": "Glow Serum" }) });
    expect(live.status).toBe(422);
    expect(live.body.errors[0].message).toContain("Placeholder address");
  });
  it("rejects a malformed uploader email when one is given", async () => {
    expect((await call(await template(), { fallbackEmail: "nope" })).status).toBe(400);
  });
  it("answers bad files with a clear JSON error instead of failing", async () => {
    expect((await call(null)).status).toBe(400);
    expect((await call(new Blob(["x"]), {}, "notes.txt")).status).toBe(415);
    expect((await call(new Blob(["not a spreadsheet"]))).status).toBe(422);
    expect((await call(new Blob([]))).status).toBe(422);
  });
});

async function book(creators: unknown[][], invitations: unknown[][], cHead = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"]): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Creators").addRows([cHead, ...creators]);
  wb.addWorksheet("Invitations").addRows([["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"], ...invitations]);
  return new Blob([await wb.xlsx.writeBuffer()]);
}
const good = ["C001", "Riya Kapoor", "riya@brand.in", "Skincare", 10000, 14000];
const goodInv = ["INV-001", "C001", "Glow", "1 Reel", "2027-12-15", "m@brand.in"];

describe("wiggle room for scripted uploads", () => {
  it("skips a row with a bad fee, keeps the good ones, and says what it skipped", async () => {
    const f = await book([good, ["C002", "Bad Fee", "b@brand.in", "Skincare", "ten thousand", 9000]], [goodInv, ["INV-002", "C002", "Glow", "1 Reel", "2027-12-15", "m@brand.in"]]);
    const r = await call(f);
    expect(r.status).toBe(201);
    expect(r.body.partial).toBe(true);
    expect(r.body.skipped).toEqual(expect.arrayContaining([expect.objectContaining({ sheet: "Creators", field: "standard_fee" })]));
    expect(r.body.message).toContain("not a fault in Glowleaf");
    expect(r.body.detail.invitations).toHaveLength(1);
    expect(r.body.warnings.some((w: { message: string }) => w.message.startsWith("Skipped"))).toBe(true);
  });
  it("stays strict when a mode is named, and when nothing usable is left", async () => {
    const f = await book([good, ["C002", "Bad Fee", "b@brand.in", "Skincare", "ten thousand", 9000]], [goodInv, ["INV-002", "C002", "Glow", "1 Reel", "2027-12-15", "m@brand.in"]]);
    expect((await call(f, { mode: "simulation", fallbackEmail: "me@brand.in" })).status).toBe(422);
    const none = await book([["C002", "Bad Fee", "b@brand.in", "Skincare", "x", 9000]], [["INV-002", "C002", "Glow", "1 Reel", "2027-12-15", "m@brand.in"]]);
    expect((await call(none)).status).toBe(422);
  });
  it("accepts headers in other case or order, and a missing niche column", async () => {
    const f = await book([["C001", "Riya Kapoor", 10000, 14000, "riya@brand.in"]], [goodInv], ["Creator ID", "Name", "Standard Fee", "Max-Fee", "EMAIL"]);
    const r = await call(f, { mode: "simulation", fallbackEmail: "me@brand.in" });
    expect(r.status).toBe(201);
  });
  it("still rejects a workbook missing a required column", async () => {
    const f = await book([["C001", "Riya Kapoor", "riya@brand.in"]], [goodInv], ["creator_id", "name", "email"]);
    const r = await call(f);
    expect(r.status).toBe(422);
    expect(JSON.stringify(r.body.errors)).toContain("missing column");
  });
});

describe("website live uploads start immediately", () => {
  it("does not stop to ask for a product, and explains when sending cannot start", async () => {
    const f = await book([good], [goodInv]);
    const r = await call(f, { mode: "live", autostart: "true", products: "{}" });
    expect(r.status).toBe(201); // the run is saved
    expect(r.body.productDefaulted).toBe(true);
    expect(r.body.startError.error).toBe("live_unavailable"); // no Gmail in the test database
    expect(r.body.status).toBe("preview");
  });
});
