import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { schema } from "@/lib/db/client";
import { handle, json, ownedRun, sameOrigin } from "@/lib/server/http";
import { runDetail } from "@/lib/server/detail";

export const runtime = "nodejs";

/**
 * Permanently deletes a campaign: its creators, messages, decisions, queued mail and failures go with it (cascade).
 * Only the campaign's own browser or the owner may do this. A running live campaign stops: its workflow ends the
 * next time it finds the run gone, and nothing further is sent. Opt-outs are kept so those creators stay suppressed.
 */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "bad_origin" }, 403);
  const { id } = await ctx.params;
  return handle(async (db) => {
    const o = await ownedRun(db, req, id, "write");
    if (!o) return json({ error: "not_found" }, 404);
    await db.delete(schema.runs).where(eq(schema.runs.id, id));
    return json({ ok: true, deleted: id });
  });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(async (db) => {
    const o = await ownedRun(db, req, id, "read");
    if (!o) return json({ error: "not_found" }, 404); // same response for missing and foreign runs
    const canAct = !!(await ownedRun(db, req, id, "write")); // open view is read-only for anyone but the owner or the run's own browser
    return json({ ...(await runDetail(db, id)), canAct });
  });
}
