import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { schema, type DB } from "../db/client";
import { limits, liveBlockers } from "../config/readiness";
import { hasGraderKey } from "./graderKey";
import { clientIpHash } from "./http";
import { consumeQuota, recordFailure, resolveFailures } from "./outbox";
import { startRun } from "./processor";
import { gmailStatus, type Run } from "./runtime";
import { verifyTurnstile } from "./turnstile";
import { runDetail } from "./detail";

export interface LiveStartResult { status: number; body: Record<string, unknown> }

/**
 * Starts real outreach for an uploaded run: prerequisites, abuse protection, quotas, then durable execution.
 * A human passes Turnstile; a trusted script presents the owner-issued grader key instead. Shared by the Start
 * button and the one-call upload so both enforce exactly the same rules.
 */
export async function startLive(db: DB, req: NextRequest, run: Run, visitorId: string, turnstileToken?: string): Promise<LiveStartResult> {
  const blockers = liveBlockers();
  const g = await gmailStatus(db);
  if (blockers.length || g.state !== "connected")
    return { status: 503, body: { error: "live_unavailable", message: "Live outreach is not configured.", blockers, gmail: g.state } };

  if (run.status === "uploaded") {
    const trusted = hasGraderKey(req);
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
    if (!trusted && !(await verifyTurnstile(turnstileToken, ip)))
      return { status: 403, body: { error: "challenge_failed", message: "Verification failed. Try again." } };
    const hour = new Date().toISOString().slice(0, 13);
    const limit = trusted ? 20 : limits().liveStartsPerHour; // trusted clients may run more tests, within the same daily caps
    const okIp = await consumeQuota(db, `live_start:ip:${clientIpHash(req)}:${hour}`, limit, 3_600_000);
    const okV = okIp && (await consumeQuota(db, `live_start:v:${visitorId}:${hour}`, limit, 3_600_000));
    if (!okIp || !okV) {
      await recordFailure(db, { runId: run.id, operation: "live_start_quota", blocking: true,
        explanation: `Live start limit reached (${limit} per hour).`, nextAction: "Start again after the hourly limit resets." });
      return { status: 429, body: { error: "quota_blocked", message: `Live start limit reached (${limit} per hour). Try again later.` } };
    }
  }
  await resolveFailures(db, run.id, "live_start_quota");

  await startRun(db, run.id, new Date());
  try {
    const { start } = await import("workflow/api");
    const { runWorkflow } = await import("../../../workflows/run");
    const wf = await start(runWorkflow, [run.id]);
    await db.update(schema.runs).set({ workflowRunId: wf.runId }).where(eq(schema.runs.id, run.id));
    await resolveFailures(db, run.id, "workflow_start");
  } catch (e) {
    await db.update(schema.runs).set({ status: "start_failed" }).where(eq(schema.runs.id, run.id));
    await recordFailure(db, { runId: run.id, operation: "workflow_start", explanation: "The durable workflow could not be started. No creator emails were sent.",
      nextAction: "Use Retry start. The run is saved and no duplicate emails will be sent." });
    console.error("workflow start failed", (e as Error).message);
  }
  return { status: 200, body: (await runDetail(db, run.id)) as unknown as Record<string, unknown> };
}
