import ExcelJS from "exceljs";

export const CREATOR_HEADERS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] as const;
export const INVITATION_HEADERS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] as const;

export interface RawCell { value: unknown; formula: boolean }
export type RawRow = Record<string, RawCell>;
export interface RawWorkbook { creators: RawRow[] | null; invitations: RawRow[] | null; headerErrors: string[] }

export interface ValidationError { sheet: string; row: number; field: string; message: string }
export interface Creator { row: number; id: string; name: string; email: string; niche: string; standardPaise: number; maxPaise: number }
export interface Invitation {
  id: string; creatorId: string; campaign: string; deliverables: string; postDeadline: string; managerEmail: string; row: number;
}
export interface ValidationResult {
  ok: boolean; errors: ValidationError[]; warnings: ValidationError[];
  creators: Creator[]; invitations: Invitation[];
}
export interface ValidateOptions { live: boolean; maxInvitations: number; now?: Date }

const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/;
const PLACEHOLDER = /@(example\.(com|org|net)|test|invalid|localhost)$/i;

function cellValue(c: ExcelJS.Cell): RawCell {
  const v = c.value as unknown;
  if (v && typeof v === "object" && "formula" in (v as object)) return { value: (v as { result?: unknown }).result, formula: true };
  if (v && typeof v === "object" && "sharedFormula" in (v as object)) return { value: (v as { result?: unknown }).result, formula: true };
  if (v && typeof v === "object" && "richText" in (v as object))
    return { value: (v as { richText: { text: string }[] }).richText.map((t) => t.text).join(""), formula: false };
  if (v && typeof v === "object" && "text" in (v as object)) return { value: (v as { text: string }).text, formula: false }; // hyperlink cell
  return { value: v, formula: false };
}

function readSheet(ws: ExcelJS.Worksheet | undefined, headers: readonly string[], label: string, headerErrors: string[]): RawRow[] | null {
  if (!ws) { headerErrors.push(`Missing sheet "${label}"`); return null; }
  // Header names match regardless of case, spacing or column order, and extra columns are ignored. "niche" is optional.
  const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const col = new Map<string, number>();
  ws.getRow(1).eachCell({ includeEmpty: false }, (c, n) => { if (!col.has(norm(c.value))) col.set(norm(c.value), n); });
  const missing = headers.filter((h) => h !== "niche" && !col.has(h));
  if (missing.length) {
    headerErrors.push(`Sheet "${label}" is missing column(s): ${missing.join(", ")}. Expected headers: ${headers.join(", ")}`);
    return null;
  }
  const rows: RawRow[] = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const raw: RawRow = {};
    headers.forEach((h) => { raw[h] = col.has(h) ? cellValue(row.getCell(col.get(h)!)) : { value: null, formula: false }; });
    raw.__row = { value: r, formula: false };
    if (headers.some((h) => str(raw[h]) !== "")) rows.push(raw);
  }
  return rows;
}

export async function parseWorkbook(buf: ArrayBuffer | Buffer): Promise<RawWorkbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as ArrayBuffer);
  const headerErrors: string[] = [];
  return {
    creators: readSheet(wb.getWorksheet("Creators"), CREATOR_HEADERS, "Creators", headerErrors),
    invitations: readSheet(wb.getWorksheet("Invitations"), INVITATION_HEADERS, "Invitations", headerErrors),
    headerErrors,
  };
}

const str = (c: RawCell | undefined) => (c?.value == null ? "" : String(c.value instanceof Date ? c.value.toISOString() : c.value).trim());

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (y: number, m: number, d: number) => {
  const x = new Date(Date.UTC(y, m, d));
  return x.getUTCFullYear() === y && x.getUTCMonth() === m && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : null;
};

/** Excel Date, ISO yyyy-mm-dd, or an unambiguous written date (27 Dec 2026, Dec 27 2026, 27/12/2026 day-first). Returns ISO or null. */
export function parseDate(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v !== "string") return null;
  const s = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return iso(+m[1], +m[2] - 1, +m[3]);
  m = /^(\d{1,2})[ \-/.]([A-Za-z]{3,9})\.?,?[ \-/.]*(\d{4})$/.exec(s);
  if (m) { const k = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()); return k < 0 ? null : iso(+m[3], k, +m[1]); }
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(s);
  if (m) { const k = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()); return k < 0 ? null : iso(+m[3], k, +m[2]); }
  m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/.exec(s);
  return m ? iso(+m[3], +m[2] - 1, +m[1]) : null;
}

function parseFee(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d{1,2})?$/.test(v.replace(/^(₹|rs\.?|inr)\s*|[,\s]/gi, "")) ? Number(v.replace(/^(₹|rs\.?|inr)\s*|[,\s]/gi, "")) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

export function validateWorkbook(raw: RawWorkbook, opts: ValidateOptions): ValidationResult {
  const errors: ValidationError[] = [];
  const warnings: ValidationError[] = [];
  const err = (sheet: string, row: number, field: string, message: string) => errors.push({ sheet, row, field, message });
  raw.headerErrors.forEach((m) => err("Workbook", 0, "-", m));
  const creators: Creator[] = [];
  const invitations: Invitation[] = [];
  if (!raw.creators || !raw.invitations) return { ok: false, errors, warnings, creators, invitations };

  const noFormula = (sheet: string, row: number, r: RawRow, fields: readonly string[]) => {
    for (const f of fields) if (r[f]?.formula) err(sheet, row, f, "Formulas are not accepted. Replace with a literal value.");
  };
  const required = (sheet: string, row: number, r: RawRow, f: string) => {
    const v = str(r[f]);
    if (!v) err(sheet, row, f, "Required value is missing.");
    return v;
  };

  const seenC = new Map<string, number>();
  for (const r of raw.creators) {
    const row = r.__row.value as number;
    noFormula("Creators", row, r, CREATOR_HEADERS);
    const id = required("Creators", row, r, "creator_id");
    const name = required("Creators", row, r, "name");
    const email = required("Creators", row, r, "email");
    const niche = str(r.niche);
    if (id && seenC.has(id)) err("Creators", row, "creator_id", `Duplicate creator_id (first seen at row ${seenC.get(id)}).`);
    else if (id) seenC.set(id, row);
    if (email && !EMAIL.test(email)) err("Creators", row, "email", "Invalid email address.");
    else if (email && PLACEHOLDER.test(email)) {
      (opts.live ? errors : warnings).push({ sheet: "Creators", row, field: "email", message: "Placeholder address is unsuitable for live delivery." });
    }
    const std = parseFee(r.standard_fee.value), max = parseFee(r.max_fee.value);
    if (std === null) err("Creators", row, "standard_fee", "Must be a finite positive number.");
    if (max === null) err("Creators", row, "max_fee", "Must be a finite positive number.");
    if (std !== null && max !== null && std > max) err("Creators", row, "standard_fee", "Standard fee must not exceed max_fee.");
    if (id && name && email && std !== null && max !== null) creators.push({ row, id, name, email: email.toLowerCase(), niche, standardPaise: std, maxPaise: max });
  }

  const ids = new Set(creators.map((c) => c.id));
  const seenI = new Map<string, number>();
  const now = opts.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  if (raw.invitations.length > opts.maxInvitations)
    err("Invitations", 0, "-", `Upload has ${raw.invitations.length} invitations; the limit is ${opts.maxInvitations}.`);
  for (const r of raw.invitations) {
    const row = r.__row.value as number;
    noFormula("Invitations", row, r, INVITATION_HEADERS);
    const id = required("Invitations", row, r, "invite_id");
    const creatorId = required("Invitations", row, r, "creator_id");
    const campaign = required("Invitations", row, r, "campaign");
    const deliverables = required("Invitations", row, r, "deliverables");
    const manager = required("Invitations", row, r, "manager_email");
    if (id && seenI.has(id)) err("Invitations", row, "invite_id", `Duplicate invite_id (first seen at row ${seenI.get(id)}).`);
    else if (id) seenI.set(id, row);
    if (creatorId && !seenC.has(creatorId)) err("Invitations", row, "creator_id", `Creator "${creatorId}" is not listed on the Creators sheet.`);
    else if (creatorId && !ids.has(creatorId)) err("Invitations", row, "creator_id", `Creator "${creatorId}" has invalid data on the Creators sheet.`);
    if (manager && !EMAIL.test(manager)) err("Invitations", row, "manager_email", "Invalid email address.");
    else if (manager && PLACEHOLDER.test(manager)) {
      (opts.live ? errors : warnings).push({ sheet: "Invitations", row, field: "manager_email", message: "Placeholder address is unsuitable for live delivery." });
    }
    const date = parseDate(r.post_deadline.value);
    if (!date) err("Invitations", row, "post_deadline", "Use an Excel date or ISO format yyyy-mm-dd.");
    else if (opts.live && date <= today) err("Invitations", row, "post_deadline", "Posting deadline must be in the future for live runs.");
    if (id && creatorId && ids.has(creatorId) && campaign && deliverables && manager && date)
      invitations.push({ id, creatorId, campaign, deliverables, postDeadline: date, managerEmail: manager.toLowerCase(), row });
  }
  return { ok: errors.length === 0, errors, warnings, creators, invitations };
}

/**
 * Lenient reading for scripted uploads: skip rows that have a problem (a bad fee, a missing value, an unknown creator,
 * a duplicate, a placeholder address in a live run) and keep the good ones. Skipped rows come back as warnings so the
 * caller can report them. Returns null when nothing usable is left, so a wholly broken workbook is still an error.
 */
export function lenient(v: ValidationResult, maxInvitations: number): ValidationResult | null {
  const bad = new Set(v.errors.map((e) => `${e.sheet}:${e.row}`));
  const seenC = new Set<string>();
  const creators = v.creators.filter((c) => !bad.has(`Creators:${c.row}`) && !seenC.has(c.id) && seenC.add(c.id));
  const seenI = new Set<string>();
  const invitations = v.invitations
    .filter((i) => !bad.has(`Invitations:${i.row}`) && seenC.has(i.creatorId) && !seenI.has(i.id) && seenI.add(i.id))
    .slice(0, maxInvitations);
  if (!invitations.length) return null;
  const used = new Set(invitations.map((i) => i.creatorId));
  return {
    ok: true, creators: creators.filter((c) => used.has(c.id)), invitations,
    errors: [], warnings: [...v.warnings, ...v.errors.map((e) => ({ ...e, message: `Skipped: ${e.message}` }))],
  };
}
