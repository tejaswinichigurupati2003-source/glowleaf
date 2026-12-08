import { and, eq, inArray, lt } from "drizzle-orm";
import { schema, type DB } from "../db/client";

/** Live runs still in progress whose heartbeat is older than `minutes`. */
export async function staleRuns(db: DB, minutes: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - minutes * 60_000);
  return db.select().from(schema.runs).where(and(
    eq(schema.runs.mode, "live"), inArray(schema.runs.status, ["running", "finalizing"]), lt(schema.runs.heartbeatAt, cutoff)));
}

/** Restarts the watchdog workflow when a live run has stalled. Cheap when nothing is stale; failures are ignored. */
export async function recoverStale(): Promise<void> {
  try {
    const { getDb } = await import("../db/client");
    if (!(await staleRuns(await getDb(), 5)).length) return;
    const { start } = await import("workflow/api");
    const { watchdogWorkflow } = await import("../../../workflows/run");
    await start(watchdogWorkflow, []);
  } catch { /* best effort: the scheduled check and the next page load try again */ }
}
