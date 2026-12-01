import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { parseWorkbook, validateWorkbook, CREATOR_HEADERS, INVITATION_HEADERS } from "../src/lib/domain/workbook";

async function build(c: unknown[][], i: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Creators").addRows([[...CREATOR_HEADERS], ...c]);
  wb.addWorksheet("Invitations").addRows([[...INVITATION_HEADERS], ...i]);
  return parseWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
}
const opts = { live: false, maxInvitations: 15, now: new Date("2026-12-01") };
const goodC = ["C001", "Riya", "riya@creators.in", "Skincare", 10000, 14000];
const goodI = ["INV-001", "C001", "Glow", "1 Reel", "2026-12-15", "mgr@brand.in"];

describe("workbook validation", () => {
  it("accepts a valid workbook and stores paise", async () => {
    const r = validateWorkbook(await build([goodC], [goodI]), opts);
    expect(r.ok).toBe(true);
    expect(r.creators[0]).toMatchObject({ standardPaise: 1000000, maxPaise: 1400000 });
  });
  it("flags placeholder addresses as warnings in simulation and errors in live", async () => {
    const raw = await build([["C001", "R", "r@example.com", "", 1, 2]], [goodI]);
    expect(validateWorkbook(raw, opts).warnings).toHaveLength(1);
    expect(validateWorkbook(raw, { ...opts, live: true }).ok).toBe(false);
  });
  it("reports unknown creator, bad fees, past deadline, duplicates with row and field", async () => {
    const r = validateWorkbook(await build(
      [["C001", "R", "bad", "", 20000, 10000]],
      [["INV-1", "C9", "G", "x", "2026-01-01", "m@b.in"], ["INV-1", "C001", "G", "x", "tomorrow", "m@b.in"]]), { ...opts, live: true });
    const keys = r.errors.map((e) => `${e.sheet}:${e.row}:${e.field}`);
    expect(keys).toEqual(expect.arrayContaining([
      "Creators:2:email", "Creators:2:standard_fee", "Invitations:2:creator_id",
      "Invitations:2:post_deadline", "Invitations:3:invite_id", "Invitations:3:post_deadline",
    ]));
  });
  it("rejects formulas in input cells", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Creators").addRows([[...CREATOR_HEADERS], ["C001", "R", "r@x.in", "", 1, 2]]);
    wb.getWorksheet("Creators")!.getCell("E2").value = { formula: "5000+5000", result: 10000 };
    wb.addWorksheet("Invitations").addRows([[...INVITATION_HEADERS], goodI]);
    const raw = await parseWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(validateWorkbook(raw, opts).errors.some((e) => e.field === "standard_fee" && /Formulas/.test(e.message))).toBe(true);
  });
  it("enforces invitation limit and missing sheets", async () => {
    const many = Array.from({ length: 16 }, (_, n) => [`I${n}`, "C001", "G", "x", "2026-12-15", "m@b.in"]);
    expect(validateWorkbook(await build([goodC], many), opts).ok).toBe(false);
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Creators");
    const raw = await parseWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
    expect(validateWorkbook(raw, opts).ok).toBe(false);
  });
});
