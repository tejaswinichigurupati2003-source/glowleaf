import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { schema } from "@/lib/db/client";
import { handle, json, ownedRun, sameOrigin } from "@/lib/server/http";
import { startRun, tickRun } from "@/lib/server/processor";
import { simDeps } from "@/lib/server/runtime";
import { startLive } from "@/lib/server/liveStart";
import { runDetail } from "@/lib/server/detail";

export const runtime = "nodejs";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "bad_origin" }, 403);
  const { id } = await ctx.params;
  return handle(async (db) => {
    const o = await ownedRun(db, req, id);
    if (!o) return json({ error: "not_found" }, 404);
    const { run, visitor } = o;
    if (run.status !== "uploaded" && run.status !== "start_failed") return json(await runDetail(db, id)); // duplicate start is a no-op

    if (run.mode === "simulation") {
      const now = new Date();
      await startRun(db, id, now);
      const fresh = (await db.select().from(schema.runs).where(eq(schema.runs.id, id)))[0];
      await tickRun(db, id, simDeps(db, fresh), now);
      return json(await runDetail(db, id));
    }

    const body = (await req.json().catch(() => ({}))) as { turnstileToken?: string };
    const r = await startLive(db, req, run, visitor.id, body.turnstileToken);
    return json(r.body, r.status);
  });
}
