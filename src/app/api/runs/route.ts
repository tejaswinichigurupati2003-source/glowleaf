import { NextRequest } from "next/server";
import { limits } from "@/lib/config/readiness";
import { lenient, parseWorkbook, validateWorkbook } from "@/lib/domain/workbook";
import { createRun } from "@/lib/server/processor";
import { ensureVisitor, handle, json, sameOrigin, visitorOf, withCookie } from "@/lib/server/http";
import { runDetail } from "@/lib/server/detail";
import { runSummaries } from "@/lib/server/summaries";
import { isOwner, openView } from "@/lib/server/owner";
import { liveReady, startLive } from "@/lib/server/liveStart";
import { sendErrorReport } from "@/lib/server/errorReport";

export const runtime = "nodejs";
const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/;

export async function GET(req: NextRequest) {
  return handle(async (db) => {
    const owner = isOwner(req);
    const open = openView();
    const v = await visitorOf(db, req);
    if (!v && !owner && !open) return json({ runs: [], owner: false, open: false });
    return json({ runs: await runSummaries(db, owner || open ? null : v!.id, { visitorId: v?.id ?? null, owner }), owner, open });
  });
}

/** Upload + validate. Creates a run record only when valid and every campaign has a product. Never sends creator email. */
export async function POST(req: NextRequest) {
  // Every refused upload is logged with its reason, so it shows up in Vercel logs (search "upload-rejected").
  const refuse = (body: { error: string; message?: string; errors?: { sheet: string; row: number; field: string; message: string }[] }, status: number, file?: File | null) => {
    console.warn("upload-rejected", JSON.stringify({ status, error: body.error, message: body.message, problems: body.errors?.slice(0, 8).map((e) => `${e.sheet} r${e.row} ${e.field}: ${e.message}`), file: file ? { name: file.name, bytes: file.size } : null, contentType: req.headers.get("content-type"), origin: req.headers.get("origin"), ua: req.headers.get("user-agent")?.slice(0, 80) }));
    return json(body, status);
  };
  if (!sameOrigin(req)) return refuse({ error: "bad_origin", message: "Cross-site request refused." }, 403);
  return handle(async (db) => {
    const lim = limits();
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    // A client that names no mode is a script: it gets real outreach (and an immediate start) whenever live is available.
    const scripted = !form?.has("mode");
    const live = form?.get("mode") === "live" || (scripted && (await liveReady(db)));
    let mode: "live" | "simulation" = live ? "live" : "simulation";
    // A script that sends only the workbook has no uploader email to give. Simulation never sends email, so it gets a
    // placeholder; live runs and the UI always supply a real one.
    const emailField = form?.get("fallbackEmail");
    // Everything is sent from the one configured mailbox. With no uploader address given, reports go to that mailbox (scripts get none).
    const sender = process.env.GMAIL_EXPECTED_SENDER_EMAIL?.trim();
    const fallbackEmail = emailField == null ? (scripted || !sender ? "uploader@unspecified.invalid" : sender) : String(emailField ?? "").trim();
    if (!(file instanceof File)) return refuse({ error: "missing_file", message: "No file field named \"file\" in a multipart/form-data upload." }, 400);
    if (!EMAIL.test(fallbackEmail)) return refuse({ error: "bad_email", message: "Enter a valid uploader email for reports." }, 400, file);
    if (file.size > lim.maxUploadBytes) return refuse({ error: "too_large", message: `File exceeds ${lim.maxUploadBytes} bytes.` }, 413, file);
    if (!/\.xlsx$/i.test(file.name)) return refuse({ error: "bad_type", message: "Only .xlsx workbooks are accepted." }, 415, file);

    let raw;
    try { raw = await parseWorkbook(Buffer.from(await file.arrayBuffer())); }
    catch { return refuse({ error: "unreadable", message: "The file could not be read as an .xlsx workbook." }, 422, file); }

    let v = validateWorkbook(raw, { live: mode === "live", maxInvitations: lim.maxInvitations });
    // A script that named no mode and sent only placeholder addresses (the template, example.com) still gets a result:
    // a simulation, which emails nobody. People using the UI are offered the same choice with a button.
    let fellBack = false, partial = false, skipped: { sheet: string; row: number; field: string; message: string }[] = [];
    if (!v.ok && scripted) {
      const kept = lenient(v, lim.maxInvitations); // keep the good rows, report the skipped ones as warnings
      if (kept) { skipped = v.errors; v = kept; partial = true; }
      else if (mode === "live" && v.errors.every((e) => e.message.startsWith("Placeholder address"))) {
        mode = "simulation"; fellBack = true;
        v = validateWorkbook(raw, { live: false, maxInvitations: lim.maxInvitations });
      }
    }
    if (!v.ok) {
      const notification = mode === "live" && fallbackEmail !== "uploader@unspecified.invalid" ? await sendErrorReport(db, fallbackEmail, v.errors) : "skipped_simulation";
      // Source cells for the affected rows so the UI can jump from an error to the record.
      const context: Record<string, string[]> = {};
      for (const [sheet, rows] of [["Creators", raw.creators], ["Invitations", raw.invitations]] as const) {
        for (const r of rows ?? []) {
          const n = r.__row.value as number;
          if (v.errors.some((e) => e.sheet === sheet && e.row === n))
            context[`${sheet}:${n}`] = Object.entries(r).filter(([k]) => k !== "__row").map(([, c]) => String(c.value ?? ""));
        }
      }
      console.warn("upload-rejected", JSON.stringify({ status: 422, error: "invalid_workbook", file: { name: file.name, bytes: file.size }, mode, problems: v.errors.slice(0, 8).map((e) => `${e.sheet} r${e.row} ${e.field}: ${e.message}`) }));
      return json({ error: "invalid_workbook", errors: v.errors, warnings: v.warnings, notification, context }, 422);
    }
    const campaigns = [...new Set(v.invitations.map((i) => i.campaign))];
    let products: Record<string, string> = {};
    try { products = JSON.parse(String(form?.get("products") ?? "{}")); } catch { /* treated as missing */ }
    let missing = campaigns.filter((c) => !String(products[c] ?? "").trim());
    // The workbook has no product column. A script that sends no `products` field at all gets the campaign name as the
    // product in simulation, so scripted inputs complete. The UI always sends the field, so people are still asked, and
    // live outreach always requires an explicit product because real emails mention it.
    const autostart = form?.get("autostart") === "true" && mode === "live";
    const defaulted = missing.length > 0 && (!form?.has("products") || autostart); // a start-immediately upload cannot stop to ask
    if (defaulted) { products = { ...products, ...Object.fromEntries(missing.map((c) => [c, c])) }; missing = []; }
    if (missing.length) return json({ status: "needs_products", campaigns, missing, warnings: v.warnings });

    const clean = Object.fromEntries(campaigns.map((c) => [c, String(products[c]).trim().slice(0, 120)]));
    const { visitor, cookie } = await ensureVisitor(db, req);
    const run = await createRun(db, { visitorId: visitor.id, mode, fallbackEmail, products: clean, v });
    // Plain words for whoever (or whatever) is calling, so a partial or simulated result is never mistaken for a full send.
    const rowsTotal = raw.invitations?.length ?? 0;
    const message = partial
      ? `${v.invitations.length} of ${rowsTotal} invitations were accepted. ${skipped.length} problem(s) in your workbook kept the other row(s) from being emailed (see "skipped"). Fix those rows and upload them again. This is a problem in the uploaded data, not a fault in Glowleaf.`
      : fellBack ? "Placeholder addresses (such as example.com) cannot receive real email, so this ran as a simulation and nothing was sent. Use real addresses to send real emails." : undefined;
    // A trusted client (owner-issued key) can upload and start real outreach in one call; everyone else previews first.
    if (mode === "live" && (form?.get("autostart") === "true" || scripted)) {
      const r = await startLive(db, req, run, visitor.id);
      return withCookie(json({ status: r.status === 200 ? "started" : "preview", runId: run.id, warnings: v.warnings, productDefaulted: defaulted, fellBackToSimulation: fellBack, partial: partial || undefined, skipped: partial ? skipped : undefined, message,
        detail: r.status === 200 ? r.body : await runDetail(db, run.id), startError: r.status === 200 ? undefined : r.body }, 201), cookie);
    }
    return withCookie(json({ status: "preview", runId: run.id, warnings: v.warnings, productDefaulted: defaulted, fellBackToSimulation: fellBack, partial: partial || undefined, skipped: partial ? skipped : undefined, message, detail: await runDetail(db, run.id) }, 201), cookie);
  });
}
