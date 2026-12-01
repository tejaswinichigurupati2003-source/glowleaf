import { NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import { json } from "@/lib/server/http";
import { staleRuns } from "@/lib/server/health";
import { safeEqual } from "@/lib/security/crypto";
import { sql } from "drizzle-orm";

export const runtime = "nodejs";

/** Authenticated health probe for the scheduled GitHub Actions check. Fails (503) when unavailable or processing is stale. */
async function probe(req: NextRequest, recover: boolean) {
  const secret = process.env.WATCHDOG_SECRET;
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!secret || !safeEqual(given, secret)) return json({ error: "unauthorized" }, 401);
  try {
    const db = await getDb();
    await db.execute(sql`select 1`);
    const stale = await staleRuns(db, 5);
    let restarted: string[] = [];
    if (recover && stale.length) {
      const { start } = await import("workflow/api");
      const { watchdogWorkflow } = await import("../../../../../workflows/run");
      await start(watchdogWorkflow, []);
      restarted = stale.map((s) => s.id);
    }
    return json({ ok: stale.length === 0, staleRuns: stale.length, recoveryStarted: restarted.length }, stale.length ? 503 : 200);
  } catch {
    return json({ ok: false, error: "unavailable" }, 503);
  }
}

export const GET = (req: NextRequest) => probe(req, false);
export const POST = (req: NextRequest) => probe(req, true);
