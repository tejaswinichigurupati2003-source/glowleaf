import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { schema, type DB } from "../db/client";
import { AdapterError, type Mailbox } from "../ports";
import type { Intent } from "../domain/run";

const { outbox, failures, invitations, suppressions, quotaCounters, events } = schema;
export const MAX_ATTEMPTS = 3;
const backoffMs = (attempt: number) => 30_000 * 2 ** (attempt - 1);

export interface Quotas { creatorEmailsPerDay: number; reportEmailsPerDay: number }

/** Atomic across instances: a single upsert that only increments while under the limit. */
export async function consumeQuota(db: DB, key: string, limit: number, ttlMs: number): Promise<boolean> {
  const expires = new Date(Date.now() + ttlMs);
  const rows = await db.insert(quotaCounters).values({ key, count: 1, expiresAt: expires })
    .onConflictDoUpdate({ target: quotaCounters.key, set: { count: sql`${quotaCounters.count} + 1` }, setWhere: sql`${quotaCounters.count} < ${limit}` })
    .returning({ count: quotaCounters.count });
  return rows.length > 0 && limit > 0;
}

export async function recordFailure(db: DB, f: {
  runId: string; invitationId?: string | null; operation: string; explanation: string;
  attempts?: number; blocking?: boolean; nextAction: string;
}) {
  const open = await db.select().from(failures).where(and(
    eq(failures.runId, f.runId), eq(failures.operation, f.operation), isNull(failures.resolvedAt),
    f.invitationId ? eq(failures.invitationId, f.invitationId) : isNull(failures.invitationId))).limit(1);
  if (open[0]) {
    await db.update(failures).set({ attempts: f.attempts ?? open[0].attempts + 1, explanation: f.explanation, nextAction: f.nextAction })
      .where(eq(failures.id, open[0].id));
    return;
  }
  await db.insert(failures).values({
    runId: f.runId, invitationId: f.invitationId ?? null, operation: f.operation, explanation: f.explanation,
    attempts: f.attempts ?? 1, blocking: f.blocking ?? true, nextAction: f.nextAction, correlationId: crypto.randomUUID(),
  });
}

export async function resolveFailures(db: DB, runId: string, operation: string, invitationId?: string | null) {
  await db.update(failures).set({ resolvedAt: new Date() }).where(and(
    eq(failures.runId, runId), eq(failures.operation, operation), isNull(failures.resolvedAt),
    invitationId ? eq(failures.invitationId, invitationId) : sql`true`));
}

export async function enqueue(db: DB, runId: string, invitationId: string | null, i: Intent) {
  await db.insert(outbox).values({
    runId, invitationId, purpose: i.purpose, idempotencyKey: `${runId}:${i.key}`,
    toEmail: i.to, subject: i.subject, body: i.body,
  }).onConflictDoNothing();
}

export interface FlushDeps { mailbox: Mailbox; quotas: Quotas; live: boolean; now: Date }

/** Deliver due outbox rows. Uncertain deliveries are reconciled against the mailbox before any resend. */
export async function flushOutbox(db: DB, runId: string, d: FlushDeps) {
  const due = await db.select().from(outbox).where(and(
    eq(outbox.runId, runId), inArray(outbox.status, ["pending", "uncertain", "quota_blocked"]),
    or(isNull(outbox.notBefore), lte(outbox.notBefore, d.now))));
  let sent = 0;
  for (const row of due) {
    const inv = row.invitationId ? (await db.select().from(invitations).where(eq(invitations.id, row.invitationId)))[0] : null;
    if (row.purpose === "creator") {
      const sup = await db.select().from(suppressions).where(eq(suppressions.email, row.toEmail)).limit(1);
      if (sup[0] || (inv?.state as { suppressed?: boolean } | undefined)?.suppressed) {
        await db.update(outbox).set({ status: "cancelled", lastError: "Recipient opted out" }).where(eq(outbox.id, row.id));
        continue;
      }
    }
    const req = { to: row.toEmail, subject: row.subject, body: row.body, key: row.idempotencyKey, threadId: row.purpose === "creator" ? inv?.gmailThreadId : null,
      kind: (row.purpose === "creator" ? "creator" : "internal") as "creator" | "internal" };
    try {
      let result = row.status === "uncertain" || row.attempts > 0 ? await d.mailbox.findSent(req) : null; // reconcile first
      if (!result) {
        if (d.live) {
          const day = d.now.toISOString().slice(0, 10);
          const creator = row.purpose === "creator";
          const ok = await consumeQuota(db, `${creator ? "creator" : "report"}:${day}`,
            creator ? d.quotas.creatorEmailsPerDay : d.quotas.reportEmailsPerDay, 86_400_000);
          if (!ok) {
            await db.update(outbox).set({ status: "quota_blocked", lastError: "Daily sending limit reached" }).where(eq(outbox.id, row.id));
            await recordFailure(db, { runId, invitationId: row.invitationId, operation: `quota:${row.id}`, blocking: false,
              explanation: "Daily sending limit reached. This message is queued, not dropped.", nextAction: "Sends automatically when the daily limit resets." });
            continue;
          }
        }
        await db.update(outbox).set({ status: "sending", attempts: row.attempts + 1 }).where(eq(outbox.id, row.id));
        result = await d.mailbox.send(req);
      }
      await db.update(outbox).set({ status: "sent", gmailMessageId: result.messageId, gmailThreadId: result.threadId, sentAt: d.now, lastError: null })
        .where(eq(outbox.id, row.id));
      await resolveFailures(db, runId, `send:${row.id}`);
      await resolveFailures(db, runId, `quota:${row.id}`);
      if (inv && row.purpose === "creator") {
        const first = !inv.gmailThreadId;
        await db.update(invitations).set({
          gmailThreadId: inv.gmailThreadId ?? result.threadId, updatedAt: d.now,
          ...(first ? { stage: "AWAITING_REPLY" } : {}),
        }).where(eq(invitations.id, inv.id));
        await db.insert(schema.messages).values({
          invitationId: inv.id, direction: "outbound", kind: row.idempotencyKey.split(":").slice(-2, -1)[0] ?? "message",
          gmailMessageId: result.messageId, subject: row.subject, body: row.body, receivedAt: d.now, processedAt: d.now,
        }).onConflictDoNothing();
      }
      sent++;
    } catch (e) {
      const err = e instanceof AdapterError ? e : new AdapterError("uncertain", (e as Error).message);
      const attempts = row.attempts + 1;
      const retryable = (err.kind === "transient" || err.kind === "uncertain") && attempts < MAX_ATTEMPTS;
      const status = retryable ? (err.kind === "uncertain" ? "uncertain" : "pending") : "failed";
      await db.update(outbox).set({
        status, attempts, lastError: err.message, notBefore: retryable ? new Date(d.now.getTime() + backoffMs(attempts)) : null,
      }).where(eq(outbox.id, row.id));
      if (!retryable) {
        const next = err.kind === "auth" ? "Reconnect Gmail on the owner setup page, then retry."
          : err.kind === "uncertain" ? "Check the Sent folder, then retry. Delivery could not be confirmed."
          : err.kind === "transient" ? "Retry after the provider recovers." : "Correct the recipient or content, then retry.";
        await recordFailure(db, { runId, invitationId: row.invitationId, operation: `send:${row.id}`, attempts,
          explanation: `Message to ${row.toEmail} was not delivered (${err.kind}).`, nextAction: next });
        await db.insert(events).values({ runId, invitationId: row.invitationId, type: "send_failed", detail: { kind: err.kind } });
      }
    }
  }
  return sent;
}

/** Guarded manual retry: re-queues only failed rows that are still permitted. */
export async function retryOutbox(db: DB, runId: string, outboxId: string): Promise<"requeued" | "cancelled" | "not_failed"> {
  const row = (await db.select().from(outbox).where(and(eq(outbox.id, outboxId), eq(outbox.runId, runId))))[0];
  if (!row || !["failed", "uncertain", "quota_blocked"].includes(row.status)) return "not_failed";
  await db.update(outbox).set({ status: "pending", attempts: 0, notBefore: null, lastError: null }).where(eq(outbox.id, outboxId));
  return "requeued"; // flushOutbox re-checks opt-out, prior delivery and quota on the next pass
}
