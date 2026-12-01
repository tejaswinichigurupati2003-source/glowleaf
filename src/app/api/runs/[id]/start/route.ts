import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { schema } from "@/lib/db/client";
import { limits, liveBlockers } from "@/lib/config/readiness";
import { clientIpHash, handle, json, ownedRun, sameOrigin } from "@/lib/server/http";
import { consumeQuota, recordFailure, resolveFailures } from "@/lib/server/outbox";
import { startRun, tickRun } from "@/lib/server/processor";
import { gmailStatus, simDeps } from "@/lib/server/runtime";
import { verifyTurnstile } from "@/lib/server/turnstile";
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

    // Live: prerequisites, abuse protection, quotas, then durable execution.
    const body = (await req.json().catch(() => ({}))) as { turnstileToken?: string };
    const blockers = liveBlockers();
    const g = await gmailStatus(db);
    if (blockers.length || g.state !== "connected")
      return json({ error: "live_unavailable", message: "Live outreach is not configured.", blockers, gmail: g.state }, 503);
    if (run.status === "uploaded") {
      const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
      if (!(await verifyTurnstile(body.turnstileToken, ip))) return json({ error: "challenge_failed", message: "Verification failed. Try again." }, 403);
      const hour = new Date().toISOString().slice(0, 13);
      const limit = limits().liveStartsPerHour;
      const okIp = await consumeQuota(db, `live_start:ip:${clientIpHash(req)}:${hour}`, limit, 3_600_000);
      const okV = okIp && (await consumeQuota(db, `live_start:v:${visitor.id}:${hour}`, limit, 3_600_000));
      if (!okIp || !okV) {
        await recordFailure(db, { runId: id, operation: "live_start_quota", blocking: true,
          explanation: `Live start limit reached (${limit} per hour).`, nextAction: "Start again after the hourly limit resets." });
        return json({ error: "quota_blocked", message: `Live start limit reached (${limit} per hour). Try again later.` }, 429);
      }
    }
    await resolveFailures(db, id, "live_start_quota");

    await startRun(db, id, new Date());
    try {
      const { start } = await import("workflow/api");
      const { runWorkflow } = await import("../../../../../../workflows/run");
      const wf = await start(runWorkflow, [id]);
      await db.update(schema.runs).set({ workflowRunId: wf.runId }).where(eq(schema.runs.id, id));
      await resolveFailures(db, id, "workflow_start");
    } catch (e) {
      await db.update(schema.runs).set({ status: "start_failed" }).where(eq(schema.runs.id, id));
      await recordFailure(db, { runId: id, operation: "workflow_start", explanation: "The durable workflow could not be started. No creator emails were sent.",
        nextAction: "Use Retry start. The run is saved and no duplicate emails will be sent." });
      console.error("workflow start failed", (e as Error).message);
    }
    return json(await runDetail(db, id));
  });
}
