import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { schema, type DB } from "../db/client";
import { initialState, type NegotiationState } from "../domain/engine";
import {
  applyReply, applyTimer, buildSummaries, escalationFollowUp, lateReply, undelivered, initialOutreach, matchesConversation, stripQuoted, WINDOW_MIN,
  type InvView,
} from "../domain/run";
import type { ValidationResult } from "../domain/workbook";
import { AdapterError, type Interpreter, type Mailbox } from "../ports";
import { enqueue, flushOutbox, recordFailure, resolveFailures, type Quotas } from "./outbox";

const { runs, invitations, messages, outbox, suppressions, events, failures } = schema;

export interface Deps { mailbox: Mailbox; interpreter: Interpreter; quotas: Quotas; live: boolean }

export async function createRun(db: DB, a: {
  visitorId: string; mode: "simulation" | "live"; fallbackEmail: string; products: Record<string, string>; v: ValidationResult;
}) {
  const [run] = await db.insert(runs).values({
    visitorId: a.visitorId, mode: a.mode, fallbackEmail: a.fallbackEmail, products: a.products,
  }).returning();
  const byId = new Map(a.v.creators.map((c) => [c.id, c]));
  await db.insert(invitations).values(a.v.invitations.map((i) => {
    const c = byId.get(i.creatorId)!;
    return {
      runId: run.id, inviteId: i.id, creatorId: c.id, creatorName: c.name, creatorEmail: c.email, campaign: i.campaign,
      product: a.products[i.campaign] ?? "", deliverables: i.deliverables, postDeadline: i.postDeadline, managerEmail: i.managerEmail,
      standardPaise: c.standardPaise, maxPaise: c.maxPaise, state: initialState(c.standardPaise, c.maxPaise),
    };
  }));
  return run;
}

const view = (r: typeof invitations.$inferSelect): InvView => ({
  inviteId: r.inviteId, creatorName: r.creatorName, creatorEmail: r.creatorEmail, managerEmail: r.managerEmail,
  campaign: r.campaign, product: r.product, deliverables: r.deliverables, postDeadline: r.postDeadline,
  state: r.state as NegotiationState, hasReplied: r.hasReplied, reminderSent: r.reminderSent,
  initialSent: r.stage !== "INITIAL_PENDING", threadId: r.gmailThreadId,
});

/** Persisted explicit start. A failure leaves status start_failed with a recorded reason; never a half-started run. */
export async function startRun(db: DB, runId: string, now: Date) {
  const run = (await db.select().from(runs).where(eq(runs.id, runId)))[0];
  if (!run) throw new Error("Run not found");
  if (run.status !== "uploaded" && run.status !== "start_failed") return run; // duplicate starts are no-ops
  await db.transaction(async (tx) => {
    await tx.update(runs).set({
      status: "running", startedAt: now, heartbeatAt: now, deadlineAt: new Date(now.getTime() + WINDOW_MIN * 60_000),
      simClock: run.mode === "simulation" ? now : null,
    }).where(eq(runs.id, runId));
    const invs = await tx.select().from(invitations).where(eq(invitations.runId, runId));
    for (const r of invs) {
      const sup = await tx.select().from(suppressions).where(eq(suppressions.email, r.creatorEmail)).limit(1);
      if (sup[0]) {
        const st = { ...(r.state as NegotiationState), suppressed: true, outcome: "DECLINED" as const };
        await tx.update(invitations).set({ state: st, outcome: "DECLINED", stage: "SUPPRESSED", nextAction: "Creator previously opted out" })
          .where(eq(invitations.id, r.id));
        continue;
      }
      await enqueue(tx as unknown as DB, runId, r.id, initialOutreach(view(r)));
    }
  });
  return (await db.select().from(runs).where(eq(runs.id, runId)))[0];
}

export async function tickRun(db: DB, runId: string, d: Deps, now: Date): Promise<{ status: string }> {
  const run = (await db.select().from(runs).where(eq(runs.id, runId)))[0];
  if (!run || !run.startedAt || run.status === "uploaded" || run.status === "start_failed") return { status: run?.status ?? "missing" };
  const flush = { mailbox: d.mailbox, quotas: d.quotas, live: d.live, now };
  const completed = run.status === "completed";
  const deadline = run.deadlineAt!;

  if (!completed) await flushOutbox(db, runId, flush);
  const invs = await db.select().from(invitations).where(eq(invitations.runId, runId));

  for (const row of invs) {
    if (row.gmailThreadId) await pollInvitation(db, run.id, row, d, deadline, completed);
  }
  if (completed) await flushOutbox(db, runId, flush); // late-reply notes queued while polling a finished run

  // Bounce notices arrive as separate threads. Surface them against the affected invitation, never as a refusal.
  if (!completed && d.mailbox.bounces) {
    try {
      const bounced = new Set(await d.mailbox.bounces(run.startedAt));
      for (const row of invs) {
        if (bounced.has(row.creatorEmail.toLowerCase())) {
          await recordFailure(db, { runId, invitationId: row.id, operation: "delivery",
            explanation: `Delivery to ${row.creatorEmail} failed (the address bounced).`,
            nextAction: "Correct the creator address in the source workbook and upload again." });
        }
      }
    } catch { /* a failed scan is retried next cycle and must never block negotiation */ }
  }

  if (!completed) {
    const elapsed = (now.getTime() - run.startedAt.getTime()) / 60_000;
    const fresh = await db.select().from(invitations).where(eq(invitations.runId, runId));
    for (const row of fresh) {
      const pending = await db.select().from(messages).where(and(eq(messages.invitationId, row.id), eq(messages.direction, "inbound"), isNull(messages.processedAt))).limit(1);
      if (pending[0] && elapsed >= WINDOW_MIN && !row.outcome) { // interpretation never succeeded: manager decides
        await escalateUninterpretable(db, run.id, row, pending[0].id);
        continue;
      }
      if (elapsed >= WINDOW_MIN && !row.outcome) { // a creator we never reached is not a silent creator
        const reason = await notReached(db, row);
        if (reason) { await escalateUndelivered(db, run.id, row, reason, now); continue; }
      }
      const step = applyTimer(view(row), elapsed);
      if (step.state === (row.state as NegotiationState) && !step.reminderSent) continue;
      await db.update(invitations).set({
        state: step.state, outcome: step.state.outcome, reminderSent: step.reminderSent ?? row.reminderSent,
        stage: step.state.outcome ? "FINAL" : step.reminderSent ? "REMINDED" : row.stage,
        nextAction: step.state.outcome === "NO_RESPONSE" ? "None. No reply within the window." : row.nextAction,
        version: row.version + 1, updatedAt: now,
      }).where(and(eq(invitations.id, row.id), eq(invitations.version, row.version)));
      for (const i of step.intents) await enqueue(db, runId, row.id, i);
    }
    await flushOutbox(db, runId, flush);
    await finalizeIfDone(db, run.id, now);
    await flushOutbox(db, runId, flush); // deliver summaries queued by finalization
  }
  await db.update(runs).set({ heartbeatAt: now }).where(eq(runs.id, runId));
  await settleReporting(db, runId);
  return { status: (await db.select().from(runs).where(eq(runs.id, runId)))[0].status };
}

async function pollInvitation(db: DB, runId: string, row: typeof invitations.$inferSelect, d: Deps, deadline: Date, late: boolean) {
  let thread;
  try {
    thread = await d.mailbox.listThread(row.gmailThreadId!);
    await resolveFailures(db, runId, "poll", row.id);
  } catch (e) {
    const err = e as AdapterError;
    await recordFailure(db, { runId, invitationId: row.id, operation: "poll", explanation: `Could not read the mailbox: ${err.message}`,
      nextAction: err.kind === "auth" ? "Reconnect Gmail on the owner setup page." : "Retries automatically on the next cycle." });
    return;
  }
  const v = view(row);
  if (thread.some((m) => m.deliveryFailure)) {
    await recordFailure(db, { runId, invitationId: row.id, operation: "delivery", explanation: `Delivery to ${row.creatorEmail} failed (bounce).`,
      nextAction: "Correct the creator address in the source workbook and upload again." });
  }
  for (const m of thread) { // unknown senders and automated messages are ignored, never authorized by subject
    if (!matchesConversation(v, { ...m, threadId: m.threadId })) continue;
    if (m.autoSubmitted) continue;
    await db.insert(messages).values({
      invitationId: row.id, direction: "inbound", kind: "reply", gmailMessageId: m.id, fromEmail: m.from,
      subject: m.subject, body: m.body, receivedAt: m.receivedAt,
    }).onConflictDoNothing();
  }
  const queue = await db.select().from(messages).where(and(eq(messages.invitationId, row.id), eq(messages.direction, "inbound"), isNull(messages.processedAt)))
    .orderBy(asc(messages.receivedAt));
  for (const msg of queue) {
    const cur = (await db.select().from(invitations).where(eq(invitations.id, row.id)))[0];
    const iv = view(cur);
    let facts;
    try {
      facts = await d.interpreter.interpret(stripQuoted(msg.body), { state: iv.state, deliverables: iv.deliverables, postDeadline: iv.postDeadline });
      await resolveFailures(db, runId, "interpret", row.id);
    } catch (e) {
      const err = e as AdapterError;
      await recordFailure(db, { runId, invitationId: row.id, operation: "interpret", explanation: `Reply could not be interpreted (${err.kind}).`,
        nextAction: "Retries automatically. If it persists, the manager is asked to review it." });
      return; // stop: keep chronological order, never invent an outcome
    }
    const afterCutoff = msg.receivedAt > deadline || late || !!cur.outcome;
    if (afterCutoff) { // late reply or withdrawal: surface, honor opt-out, never reopen
      await db.transaction(async (tx) => {
        if (facts.optOut) await tx.insert(suppressions).values({ email: cur.creatorEmail, reason: "opt-out (late)" }).onConflictDoNothing();
        await tx.update(messages).set({ processedAt: new Date(), decision: { facts, late: true } }).where(eq(messages.id, msg.id));
        await tx.insert(events).values({ runId, invitationId: cur.id, type: facts.optOut ? "late_optout" : "late_reply", detail: { excerpt: facts.evidence } });
        // Never after an opt-out, never reopening anything. Escalated creators get one courtesy note; a creator who replies
        // only after the window closed gets one holding note and the manager is told. Confirmed or declined creators get nothing.
        if (!facts.optOut && !(cur.state as NegotiationState).suppressed) {
          const intents = cur.outcome === "ESCALATED" ? [escalationFollowUp(iv)] : !cur.outcome || cur.outcome === "NO_RESPONSE" ? lateReply(iv, facts.evidence) : [];
          for (const i of intents) await enqueue(tx as unknown as DB, runId, cur.id, i);
        }
      });
      continue;
    }
    const n = (await db.select().from(messages).where(and(eq(messages.invitationId, cur.id), eq(messages.direction, "inbound"), isNotNull(messages.processedAt)))).length + 1;
    const step = applyReply(iv, facts, n);
    await db.transaction(async (tx) => {
      const upd = await tx.update(invitations).set({
        state: step.state, outcome: step.state.outcome, hasReplied: true, version: cur.version + 1, updatedAt: new Date(),
        stage: step.state.outcome ? "FINAL" : "NEGOTIATING",
        nextAction: step.state.outcome === "ESCALATED" ? "Manager decision requested" : step.state.outcome ? "None" : "Awaiting creator reply",
      }).where(and(eq(invitations.id, cur.id), eq(invitations.version, cur.version))).returning({ id: invitations.id });
      if (!upd.length) throw new Error("Concurrent change; retried next cycle");
      if (step.state.suppressed) {
        await tx.insert(suppressions).values({ email: cur.creatorEmail, reason: "opt-out" }).onConflictDoNothing();
        await tx.update(outbox).set({ status: "cancelled", lastError: "Recipient opted out" })
          .where(and(eq(outbox.invitationId, cur.id), eq(outbox.purpose, "creator"), inArray(outbox.status, ["pending", "uncertain", "quota_blocked", "failed"])));
      }
      await tx.update(messages).set({
        processedAt: new Date(), decision: { facts, action: step.intents.map((i) => i.kind), outcome: step.state.outcome },
      }).where(eq(messages.id, msg.id));
      for (const i of step.intents) await enqueue(tx as unknown as DB, runId, cur.id, i);
    });
  }
}

async function escalateUninterpretable(db: DB, runId: string, row: typeof invitations.$inferSelect, messageId: string) {
  const step = applyReply(view(row), { intent: "other", feeInr: null, currency: "INR", optOut: false, evidence: "Reply could not be interpreted automatically.",
    conditions: [{ type: "other", excerpt: "Unreadable reply" }] }, 99);
  await db.transaction(async (tx) => {
    await tx.update(invitations).set({ state: step.state, outcome: "ESCALATED", stage: "FINAL", nextAction: "Manager review requested", version: row.version + 1 })
      .where(eq(invitations.id, row.id));
    await tx.update(messages).set({ processedAt: new Date(), decision: { uninterpretable: true } }).where(eq(messages.id, messageId));
    for (const i of step.intents) await enqueue(tx as unknown as DB, runId, row.id, i);
  });
}

/** Why this creator was never reached, or null when they were (so a missing reply really is silence). */
async function notReached(db: DB, row: typeof invitations.$inferSelect): Promise<string | null> {
  if (row.hasReplied || (row.state as NegotiationState).suppressed) return null;
  if (!row.gmailThreadId) return "The invitation could not be delivered to the creator.";
  const open = await db.select().from(failures).where(and(eq(failures.invitationId, row.id), eq(failures.operation, "delivery"), isNull(failures.resolvedAt))).limit(1);
  return open[0] ? "The invitation bounced, so the creator's address looks wrong." : null;
}

async function escalateUndelivered(db: DB, runId: string, row: typeof invitations.$inferSelect, reason: string, now: Date) {
  const state = { ...(row.state as NegotiationState), outcome: "ESCALATED" as const };
  await db.transaction(async (tx) => {
    const upd = await tx.update(invitations).set({ state, outcome: "ESCALATED", stage: "FINAL", nextAction: "Manager review requested: creator could not be reached", version: row.version + 1, updatedAt: now })
      .where(and(eq(invitations.id, row.id), eq(invitations.version, row.version))).returning({ id: invitations.id });
    if (!upd.length) return; // changed concurrently; the next cycle re-evaluates
    await tx.update(outbox).set({ status: "cancelled", lastError: "Escalated: creator could not be reached" })
      .where(and(eq(outbox.invitationId, row.id), eq(outbox.purpose, "creator"), inArray(outbox.status, ["pending", "quota_blocked"])));
    await enqueue(tx as unknown as DB, runId, row.id, undelivered(view({ ...row, state }), reason));
  });
}

async function finalizeIfDone(db: DB, runId: string, now: Date) {
  const invs = await db.select().from(invitations).where(eq(invitations.runId, runId));
  if (invs.some((i) => !i.outcome)) return;
  const run = (await db.select().from(runs).where(eq(runs.id, runId)))[0];
  if (run.businessCompletedAt) return;
  const summaries = buildSummaries(invs.map((i) => ({
    inviteId: i.inviteId, outcome: i.outcome!, confirmedPaise: (i.state as NegotiationState).confirmedPaise, campaign: i.campaign, managerEmail: i.managerEmail,
  })));
  await db.transaction(async (tx) => {
    for (const s of summaries) {
      await tx.insert(outbox).values({
        runId, purpose: "summary", idempotencyKey: `${runId}:${s.key}`, toEmail: s.to, subject: s.subject, body: s.body,
      }).onConflictDoNothing();
    }
    await tx.update(runs).set({ status: "finalizing", businessCompletedAt: now }).where(eq(runs.id, runId));
  });
}

/** Business completion and reporting completion are distinct. */
async function settleReporting(db: DB, runId: string) {
  const run = (await db.select().from(runs).where(eq(runs.id, runId)))[0];
  if (run.status !== "finalizing") return;
  const rows = await db.select().from(outbox).where(and(eq(outbox.runId, runId), eq(outbox.purpose, "summary")));
  if (rows.length && rows.every((r) => r.status === "sent" || r.status === "cancelled")) {
    await db.update(runs).set({ status: "completed", reportingCompletedAt: new Date() }).where(eq(runs.id, runId));
  }
}

export { flushOutbox };
