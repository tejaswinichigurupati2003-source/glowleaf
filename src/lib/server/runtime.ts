import { eq } from "drizzle-orm";
import { schema, type DB } from "../db/client";
import { limits, liveBlockers } from "../config/readiness";
import { geminiInterpreter } from "../adapters/gemini";
import { gmailMailbox } from "../adapters/gmail";
import { dbSimMailbox } from "../adapters/simdb";
import { simInterpreter } from "../adapters/sim";
import { decrypt } from "../security/crypto";
import { AdapterError } from "../ports";
import type { Deps } from "./processor";

export type Run = typeof schema.runs.$inferSelect;

export const quotasFromEnv = () => {
  const l = limits();
  return { creatorEmailsPerDay: l.creatorEmailsPerDay, reportEmailsPerDay: l.reportEmailsPerDay };
};

export async function gmailStatus(db: DB) {
  const c = (await db.select().from(schema.gmailConnection).where(eq(schema.gmailConnection.id, "owner")).limit(1))[0];
  const expected = process.env.GMAIL_EXPECTED_SENDER_EMAIL?.toLowerCase();
  if (!c) return { state: "pending" as const, row: null };
  if (c.status !== "connected") return { state: "reauth_required" as const, row: c };
  if (expected && c.email.toLowerCase() !== expected) return { state: "wrong_mailbox" as const, row: c };
  return { state: "connected" as const, row: c };
}

/** Live dependencies. Throws AdapterError(auth) when Gmail is not usable so callers can surface a persistent state. */
export async function liveDeps(db: DB): Promise<Deps> {
  const g = await gmailStatus(db);
  if (g.state !== "connected" || !g.row) throw new AdapterError("auth", "Gmail is not connected");
  return {
    mailbox: gmailMailbox(decrypt(g.row.refreshTokenEnc), g.row.email),
    interpreter: geminiInterpreter(),
    quotas: quotasFromEnv(), live: true,
  };
}

export function simDeps(db: DB, run: Run): Deps & { mailbox: ReturnType<typeof dbSimMailbox> } {
  return { mailbox: dbSimMailbox(db, run.id, () => run.simClock ?? new Date()), interpreter: simInterpreter, quotas: quotasFromEnv(), live: false };
}

export const liveReady = (db: DB) => gmailStatus(db).then((g) => ({ blockers: liveBlockers(), gmail: g.state }));
