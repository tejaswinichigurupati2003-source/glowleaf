import { sleep } from "workflow";

export interface TickResult { done: boolean; status: string }

/**
 * Durable live-run workflow. Waiting uses workflow sleep (no browser timers, no long HTTP request).
 * Every cycle is idempotent, so duplicate or restarted executions are safe.
 */
export async function runWorkflow(runId: string): Promise<TickResult> {
  "use workflow";
  let last: TickResult = { done: false, status: "running" };
  for (let n = 0; n < 400; n++) { // ~6.5h ceiling; the 2h business window ends well before this
    last = await tickStep(runId);
    if (last.done) break;
    await sleep("60s");
  }
  // Grace period: keep answering late replies for 24h (every 5 min) after the run completes. Never reopens a decision.
  if (last.status === "completed") {
    for (let g = 0; g < 288; g++) {
      await sleep("5m");
      if ((await tickStep(runId)).status === "missing") break;
    }
  }
  return last;
}

async function tickStep(runId: string): Promise<TickResult> {
  "use step";
  const { getDb } = await import("../src/lib/db/client");
  const { tickRun } = await import("../src/lib/server/processor");
  const { liveDeps } = await import("../src/lib/server/runtime");
  const { recordFailure, resolveFailures } = await import("../src/lib/server/outbox");
  const db = await getDb();
  try {
    const deps = await liveDeps(db);
    const r = await tickRun(db, runId, deps, new Date());
    await resolveFailures(db, runId, "gmail_disconnected");
    await resolveFailures(db, runId, "stale_processing");
    return { done: r.status === "completed" || r.status === "missing", status: r.status };
  } catch (e) {
    const err = e as { kind?: string; message?: string };
    try {
      await recordFailure(db, {
        runId, operation: err.kind === "auth" ? "gmail_disconnected" : "processing_cycle",
        explanation: err.kind === "auth" ? "Gmail is disconnected or authorization was revoked." : "A processing cycle failed and will be retried.",
        nextAction: err.kind === "auth" ? "Reconnect Gmail on the owner setup page. Processing resumes automatically." : "Retries automatically on the next cycle.",
      });
    } catch { return { done: true, status: "missing" }; } // the campaign was deleted mid-cycle: stop quietly
    return { done: false, status: "degraded" };
  }
}

/** Separate watchdog: restarts workflows for live runs whose heartbeat has gone stale. */
export async function watchdogWorkflow(): Promise<{ restarted: string[] }> {
  "use workflow";
  return await watchdogStep();
}

async function watchdogStep(): Promise<{ restarted: string[] }> {
  "use step";
  const { getDb } = await import("../src/lib/db/client");
  const { staleRuns } = await import("../src/lib/server/health");
  const { start } = await import("workflow/api");
  const { recordFailure } = await import("../src/lib/server/outbox");
  const db = await getDb();
  const restarted: string[] = [];
  for (const run of await staleRuns(db, 5)) {
    await recordFailure(db, { runId: run.id, operation: "stale_processing", blocking: false,
      explanation: "Processing heartbeat is stale. The watchdog restarted the run workflow.",
      nextAction: "No action needed unless this persists." });
    await start(runWorkflow, [run.id]);
    restarted.push(run.id);
  }
  return { restarted };
}
