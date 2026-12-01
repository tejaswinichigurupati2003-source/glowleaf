import { desc, eq, inArray, isNull, and } from "drizzle-orm";
import { schema, type DB } from "../db/client";
import type { NegotiationState } from "../domain/engine";

const { runs, invitations, outbox, messages, failures } = schema;

export type OutcomeKey = "CONFIRMED" | "ESCALATED" | "DECLINED" | "NO_RESPONSE" | "OPEN";

/** One campaign run's performance, for the home overview. Only the requesting visitor's runs. */
/** Pass a visitor id for one workspace, or null for the Owner view across every workspace. */
export async function runSummaries(db: DB, visitorId: string | null, actor: { visitorId: string | null; owner: boolean } = { visitorId, owner: false }) {
  const rows = await db.select().from(runs).where(visitorId ? eq(runs.visitorId, visitorId) : undefined).orderBy(desc(runs.createdAt));
  if (!rows.length) return [];
  const runIds = rows.map((r) => r.id);

  const invs = await db.select({
    id: invitations.id, runId: invitations.runId, outcome: invitations.outcome, state: invitations.state,
    maxPaise: invitations.maxPaise, hasReplied: invitations.hasReplied,
  }).from(invitations).where(inArray(invitations.runId, runIds));
  const out = await db.select({ runId: outbox.runId, status: outbox.status, purpose: outbox.purpose }).from(outbox).where(inArray(outbox.runId, runIds));
  const inbound = invs.length
    ? await db.select({ invitationId: messages.invitationId }).from(messages)
        .where(and(inArray(messages.invitationId, invs.map((i) => i.id)), eq(messages.direction, "inbound")))
    : [];
  const open = await db.select({ runId: failures.runId }).from(failures).where(and(inArray(failures.runId, runIds), isNull(failures.resolvedAt)));

  const runOf = new Map(invs.map((i) => [i.id, i.runId]));
  return rows.map((r) => {
    const mine = invs.filter((i) => i.runId === r.id);
    const counts: Record<OutcomeKey, number> = { CONFIRMED: 0, ESCALATED: 0, DECLINED: 0, NO_RESPONSE: 0, OPEN: 0 };
    let confirmedPaise = 0;
    for (const i of mine) {
      counts[i.outcome ?? "OPEN"]++;
      if (i.outcome === "CONFIRMED") confirmedPaise += (i.state as NegotiationState).confirmedPaise ?? 0;
    }
    return {
      id: r.id, mode: r.mode, status: r.status,
      /** Whether the requester may act on (start, retry, delete) this campaign, versus only read it. */
      canAct: actor.owner || (!!actor.visitorId && r.visitorId === actor.visitorId), createdAt: r.createdAt, startedAt: r.startedAt, deadlineAt: r.deadlineAt,
      completedAt: r.businessCompletedAt, simClock: r.simClock,
      campaigns: Object.keys(r.products), products: Object.values(r.products),
      total: mine.length, counts, confirmedPaise, maxExposurePaise: mine.reduce((a, i) => a + i.maxPaise, 0),
      replied: mine.filter((i) => i.hasReplied).length,
      emailsSent: out.filter((o) => o.runId === r.id && o.purpose === "creator" && o.status === "sent").length, // creator-facing mail only
      repliesReceived: inbound.filter((m) => runOf.get(m.invitationId) === r.id).length,
      needsAttention: open.filter((f) => f.runId === r.id).length,
    };
  });
}
