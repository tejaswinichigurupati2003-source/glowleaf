import { readiness } from "@/lib/config/readiness";
import { getDb, DatabaseNotConfigured } from "@/lib/db/client";
import { after } from "next/server";
import { json } from "@/lib/server/http";
import { recoverStale } from "@/lib/server/health";
import { gmailStatus } from "@/lib/server/runtime";

export const runtime = "nodejs";

/** Public integration readiness: states only. Never values, never mailbox addresses. */
export async function GET() {
  after(recoverStale); // any page load also restarts a stalled run, so recovery never depends on the scheduler alone
  const r = Object.fromEntries(readiness().map((x) => [x.integration, x.ready]));
  let database: "ready" | "not_configured" | "unreachable" = "ready";
  let gmail: string = "pending";
  try { gmail = (await gmailStatus(await getDb())).state; }
  catch (e) { database = e instanceof DatabaseNotConfigured ? "not_configured" : "unreachable"; }
  const liveEnabled = database === "ready" && gmail === "connected" && r.gemini && r.secrets && r.core;
  return json({ database, gmail, gemini: r.gemini ? "ready" : "pending", liveEnabled });
}
