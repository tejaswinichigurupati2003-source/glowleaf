import ExcelJS from "exceljs";
import { CREATOR_HEADERS, INVITATION_HEADERS } from "@/lib/domain/workbook";

export const runtime = "nodejs";

/** Sample workbook with the exact contract. Its example.com addresses are placeholders and are rejected for live runs. */
export async function GET() {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Creators").addRows([
    [...CREATOR_HEADERS],
    ["C001", "Riya Kapoor", "riya.kapoor@example.com", "Skincare", 10000, 14000],
    ["C002", "Arjun Mehta", "arjun.mehta@example.com", "Skincare", 8000, 9000],
    ["C003", "Neha Iyer", "neha.iyer@example.com", "Wellness", 12000, 15000],
    ["C004", "Kabir Shah", "kabir.shah@example.com", "Lifestyle", 9000, 11000],
  ]);
  const d = new Date(Date.now() + 21 * 86_400_000).toISOString().slice(0, 10);
  wb.addWorksheet("Invitations").addRows([
    [...INVITATION_HEADERS],
    ...["C001", "C002", "C003", "C004"].map((c, i) => [`INV-00${i + 1}`, c, "Glow Serum Launch", "1 Reel and 2 Stories", d, "manager@example.com"]),
  ]);
  const buf = await wb.xlsx.writeBuffer();
  return new Response(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="Glowleaf_Input_Template.xlsx"',
    },
  });
}
