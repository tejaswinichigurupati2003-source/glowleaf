import { readiness } from "@/lib/config/readiness";
import { getDb, DatabaseNotConfigured } from "@/lib/db/client";
import { json } from "@/lib/server/http";
import { gmailStatus } from "@/lib/server/runtime";

export const runtime = "nodejs";

/** Public integration readiness: states only. Never values, never mailbox addresses. */
export async function GET() {
  const r = Object.fromEntries(readiness().map((x) => [x.integration, x.ready]));
  let database: "ready" | "not_configured" | "unreachable" = "ready";
  let gmail: string = "pending";
  try { gmail = (await gmailStatus(await getDb())).state; }
  catch (e) { database = e instanceof DatabaseNotConfigured ? "not_configured" : "unreachable"; }
  const liveEnabled = database === "ready" && gmail === "connected" && r.gemini && r.turnstile && r.secrets && r.core;
  return json({ database, gmail, gemini: r.gemini ? "ready" : "pending", turnstile: r.turnstile ? "ready" : "pending", liveEnabled });
}
