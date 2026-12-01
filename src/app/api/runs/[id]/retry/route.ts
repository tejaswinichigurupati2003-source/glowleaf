import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/lib/db/client";
import { handle, json, ownedRun, sameOrigin } from "@/lib/server/http";
import { resolveFailures, retryOutbox } from "@/lib/server/outbox";
import { startRun, tickRun } from "@/lib/server/processor";
import { liveDeps, simDeps } from "@/lib/server/runtime";
import { runDetail } from "@/lib/server/detail";

export const runtime = "nodejs";
const Body = z.union([z.object({ outboxId: z.string().min(1) }), z.object({ restart: z.literal(true) })]);

/** Guarded recovery. Rechecks run state, opt-outs, quotas and prior delivery inside the shared processor. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "bad_origin" }, 403);
  const { id } = await ctx.params;
  return handle(async (db) => {
    const o = await ownedRun(db, req, id);
    if (!o) return json({ error: "not_found" }, 404);
    const body = Body.safeParse(await req.json().catch(() => null));
    if (!body.success) return json({ error: "bad_request" }, 400);
    const run = o.run;

    if ("restart" in body.data) {
      if (run.status !== "start_failed" || run.mode !== "live") return json({ error: "not_restartable" }, 409);
      try {
        const { start } = await import("workflow/api");
        const { runWorkflow } = await import("../../../../../../workflows/run");
        await startRun(db, id, new Date());
        const wf = await start(runWorkflow, [id]);
        await db.update(schema.runs).set({ workflowRunId: wf.runId, status: "running" }).where(eq(schema.runs.id, id));
        await resolveFailures(db, id, "workflow_start");
      } catch {
        await db.update(schema.runs).set({ status: "start_failed" }).where(eq(schema.runs.id, id));
        return json({ error: "restart_failed", message: "The workflow still could not be started.", detail: await runDetail(db, id) }, 502);
      }
      return json(await runDetail(db, id));
    }

    const result = await retryOutbox(db, id, body.data.outboxId);
    if (result === "not_failed") return json({ error: "nothing_to_retry" }, 409);
    const now = run.simClock ?? new Date();
    try {
      await tickRun(db, id, run.mode === "simulation" ? simDeps(db, run) : await liveDeps(db), now);
    } catch { /* surfaced as a persistent failure by the processor or the next workflow cycle */ }
    return json(await runDetail(db, id));
  });
}
