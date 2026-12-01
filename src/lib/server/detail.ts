import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { schema, type DB } from "../db/client";
import type { NegotiationState } from "../domain/engine";
import { initialOutreach, type InvView } from "../domain/run";
import { gmailStatus } from "./runtime";

const { invitations, messages, failures, outbox, events, runs } = schema;

/** Everything the workspace needs for one run. Never includes other visitors' data. */
export async function runDetail(db: DB, runId: string) {
  const run = (await db.select().from(runs).where(eq(runs.id, runId)))[0];
  const invs = await db.select().from(invitations).where(eq(invitations.runId, runId)).orderBy(asc(invitations.inviteId));
  const ids = invs.map((i) => i.id);
  const msgs = ids.length ? await db.select().from(messages).where(inArray(messages.invitationId, ids)).orderBy(asc(messages.receivedAt)) : [];
  const fails = await db.select().from(failures).where(and(eq(failures.runId, runId), isNull(failures.resolvedAt))).orderBy(desc(failures.createdAt));
  const out = await db.select().from(outbox).where(eq(outbox.runId, runId));
  const evs = await db.select().from(events).where(eq(events.runId, runId)).orderBy(desc(events.at)).limit(50);
  const g = await gmailStatus(db);

  const rows = invs.map((i) => {
    const s = i.state as NegotiationState;
    return {
      id: i.id, inviteId: i.inviteId, creatorName: i.creatorName, creatorEmail: i.creatorEmail, campaign: i.campaign, product: i.product,
      deliverables: i.deliverables, postDeadline: i.postDeadline, managerEmail: i.managerEmail,
      standardPaise: i.standardPaise, maxPaise: i.maxPaise, offerPaise: s.offerPaise, confirmedPaise: s.confirmedPaise,
      outcome: i.outcome, stage: i.stage, nextAction: i.nextAction, suppressed: s.suppressed, responses: s.responses,
      messages: msgs.filter((m) => m.invitationId === i.id).map((m) => ({
        id: m.id, direction: m.direction, kind: m.kind, subject: m.subject, body: m.body, at: m.receivedAt, decision: m.decision,
      })),
      errors: fails.filter((f) => f.invitationId === i.id).map((f) => f.id),
    };
  });
  const counts = { CONFIRMED: 0, DECLINED: 0, NO_RESPONSE: 0, ESCALATED: 0, OPEN: 0 };
  for (const r of rows) counts[r.outcome ?? "OPEN"]++;
  const first = invs[0];
  const sample = first ? initialOutreach({
    inviteId: first.inviteId, creatorName: first.creatorName, creatorEmail: first.creatorEmail, managerEmail: first.managerEmail,
    campaign: first.campaign, product: first.product, deliverables: first.deliverables, postDeadline: first.postDeadline,
    state: first.state as NegotiationState, hasReplied: false, reminderSent: false, initialSent: false, threadId: null,
  } satisfies InvView) : null;
  const now = run.simClock ?? new Date();
  return {
    run: {
      id: run.id, mode: run.mode, status: run.status, startedAt: run.startedAt, deadlineAt: run.deadlineAt, heartbeatAt: run.heartbeatAt,
      simClock: run.simClock, businessCompletedAt: run.businessCompletedAt, reportingCompletedAt: run.reportingCompletedAt,
      products: run.products, fallbackEmail: run.fallbackEmail,
      heartbeatStale: run.mode === "live" && ["running", "finalizing"].includes(run.status) && !!run.heartbeatAt && now.getTime() - run.heartbeatAt.getTime() > 5 * 60_000,
    },
    counts, invitations: rows,
    maxExposurePaise: rows.reduce((a, r) => a + r.maxPaise, 0), // ceiling of approved fees, not a budget
    /** The brief's report format, one line per decided invitation: INV-001 | CONFIRMED | 12000 */
    reportLines: rows.filter((r) => r.outcome).map((r) => `${r.inviteId} | ${r.outcome} | ${r.outcome === "CONFIRMED" && r.confirmedPaise ? r.confirmedPaise / 100 : "-"}`),
    sampleOutreach: sample && { to: sample.to, subject: sample.subject, body: sample.body },
    failures: fails.map((f) => ({ id: f.id, invitationId: f.invitationId, operation: f.operation, explanation: f.explanation, attempts: f.attempts,
      blocking: f.blocking, nextAction: f.nextAction, correlationId: f.correlationId, at: f.createdAt })),
    outbox: out.map((o) => ({ id: o.id, invitationId: o.invitationId, purpose: o.purpose, to: o.toEmail, subject: o.subject, status: o.status,
      attempts: o.attempts, lastError: o.lastError, at: o.sentAt ?? o.createdAt })),
    events: evs.map((e) => ({ type: e.type, at: e.at, invitationId: e.invitationId })),
    gmail: g.state,
  };
}
