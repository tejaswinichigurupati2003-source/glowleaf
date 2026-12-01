import { and, eq, inArray, lt } from "drizzle-orm";
import { schema, type DB } from "../db/client";

/** Live runs still in progress whose heartbeat is older than `minutes`. */
export async function staleRuns(db: DB, minutes: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - minutes * 60_000);
  return db.select().from(schema.runs).where(and(
    eq(schema.runs.mode, "live"), inArray(schema.runs.status, ["running", "finalizing"]), lt(schema.runs.heartbeatAt, cutoff)));
}
