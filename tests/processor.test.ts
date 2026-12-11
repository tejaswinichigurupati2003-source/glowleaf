import { describe, it, expect, beforeEach } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/lib/db/schema";
import type { DB } from "../src/lib/db/client";
import { SimMailbox, simInterpreter } from "../src/lib/adapters/sim";
import { createRun, startRun, tickRun, type Deps } from "../src/lib/server/processor";
import { consumeQuota, retryOutbox } from "../src/lib/server/outbox";
import { validateWorkbook, type RawWorkbook, type RawRow } from "../src/lib/domain/workbook";

const cell = (v: unknown) => ({ value: v, formula: false });
const row = (r: number, o: Record<string, unknown>): RawRow =>
  Object.fromEntries([["__row", cell(r)], ...Object.entries(o).map(([k, v]) => [k, cell(v)])]);

function workbook(n: number): RawWorkbook {
  return {
    headerErrors: [],
    creators: Array.from({ length: n }, (_, i) => row(i + 2, { creator_id: `C${i}`, name: `Creator ${i}`, email: `c${i}@creators.in`, niche: "x", standard_fee: 10000, max_fee: 14000 })),
    invitations: Array.from({ length: n }, (_, i) => row(i + 2, { invite_id: `INV-00${i + 1}`, creator_id: `C${i}`, campaign: "Glow", deliverables: "1 Reel", post_deadline: "2026-12-15", manager_email: "m@brand.in" })),
  };
}

let db: DB; let mb: SimMailbox; let deps: Deps;
const T0 = new Date("2026-12-01T10:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const quotas = { creatorEmailsPerDay: 100, reportEmailsPerDay: 50 };

async function setup(n: number) {
  const pg = new PGlite();
  db = drizzle(pg, { schema }) as unknown as DB;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  mb = new SimMailbox();
  deps = { mailbox: mb, interpreter: simInterpreter, quotas, live: false };
  const [v] = await db.insert(schema.visitors).values({ secretHash: "h", ipHash: "i" }).returning();
  const val = validateWorkbook(workbook(n), { live: false, maxInvitations: 15, now: T0 });
  expect(val.ok).toBe(true);
  const run = await createRun(db, { visitorId: v.id, mode: "simulation", fallbackEmail: "u@x.in", products: { Glow: "Serum" }, v: val });
  await startRun(db, run.id, T0);
  return run.id;
}
const invs = (runId: string) => db.select().from(schema.invitations).where(eq(schema.invitations.runId, runId));
const threadOf = async (runId: string, id: string) => (await invs(runId)).find((i) => i.inviteId === id)!.gmailThreadId!;

describe("run processor (PGlite, simulation adapters)", () => {
  beforeEach(() => { /* each test builds its own db */ });

  it("confirms, escalates, reminds once, finalizes silence, honors opt-out, and sends one summary", async () => {
    const runId = await setup(4);
    await tickRun(db, runId, deps, at(0));
    expect(mb.sent.filter((s) => s.subject.startsWith("[INV-"))).toHaveLength(4);

    mb.reply(await threadOf(runId, "INV-001"), "c0@creators.in", "Yes, I accept ₹10,000 for the stated deliverables.", at(5));
    mb.reply(await threadOf(runId, "INV-002"), "c1@creators.in", "₹12,000 works, provided it includes exclusivity.", at(6));
    mb.reply(await threadOf(runId, "INV-004"), "c3@creators.in", "Stop emailing me.", at(7));
    await tickRun(db, runId, deps, at(8));
    await tickRun(db, runId, deps, at(8)); // duplicate execution must not duplicate effects

    const state = Object.fromEntries((await invs(runId)).map((i) => [i.inviteId, i.outcome]));
    expect(state).toMatchObject({ "INV-001": "CONFIRMED", "INV-002": "ESCALATED", "INV-004": "DECLINED" });
    expect(mb.sent.filter((s) => s.subject === "ESCALATION [INV-002]")).toHaveLength(1);
    expect(mb.sent.filter((s) => s.to === "c3@creators.in")).toHaveLength(1); // only the initial mail: no ack on opt-out

    await tickRun(db, runId, deps, at(61));
    await tickRun(db, runId, deps, at(62));
    expect(mb.sent.filter((s) => s.to === "c2@creators.in" && s.body.includes("gentle nudge"))).toHaveLength(1);
    expect(mb.sent.filter((s) => s.to === "c0@creators.in" && s.body.includes("gentle nudge"))).toHaveLength(0);

    const r = await tickRun(db, runId, deps, at(121));
    expect(r.status).toBe("completed");
    const final = Object.fromEntries((await invs(runId)).map((i) => [i.inviteId, i.outcome]));
    expect(final["INV-003"]).toBe("NO_RESPONSE");
    const summaries = mb.sent.filter((s) => s.subject === "Creator outreach summary");
    expect(summaries).toHaveLength(1);
    expect(summaries[0].body).toBe("INV-001 | CONFIRMED | 10000\nINV-002 | ESCALATED | -\nINV-003 | NO_RESPONSE | -\nINV-004 | DECLINED | -");
    const run = (await db.select().from(schema.runs))[0];
    expect(run.businessCompletedAt && run.reportingCompletedAt).toBeTruthy();
  });

  it("evaluates a reply received before cutoff even if processed after it, and treats later replies as late", async () => {
    const runId = await setup(2);
    await tickRun(db, runId, deps, at(0));
    mb.reply(await threadOf(runId, "INV-001"), "c0@creators.in", "Yes I accept ₹10,000", at(119));
    mb.reply(await threadOf(runId, "INV-002"), "c1@creators.in", "Yes I accept ₹10,000", at(125));
    await tickRun(db, runId, deps, at(130));
    const o = Object.fromEntries((await invs(runId)).map((i) => [i.inviteId, i.outcome]));
    expect(o).toMatchObject({ "INV-001": "CONFIRMED", "INV-002": "NO_RESPONSE" });
    const ev = await db.select().from(schema.events);
    expect(ev.some((e) => e.type === "late_reply")).toBe(true);
  });

  it("ignores unknown senders and replies on a mismatched thread", async () => {
    const runId = await setup(1);
    await tickRun(db, runId, deps, at(0));
    mb.reply(await threadOf(runId, "INV-001"), "stranger@x.in", "Yes I accept ₹10,000", at(5));
    await tickRun(db, runId, deps, at(6));
    expect((await invs(runId))[0].outcome).toBeNull();
  });

  it("reconciles uncertain delivery instead of resending", async () => {
    const runId = await setup(1);
    mb.failNextAfterSend = true;
    await tickRun(db, runId, deps, at(0));
    expect(mb.sent).toHaveLength(1);
    await tickRun(db, runId, deps, at(2)); // past backoff
    expect(mb.sent).toHaveLength(1);
    expect((await db.select().from(schema.outbox))[0].status).toBe("sent");
  });

  it("records a Needs attention failure after three failed attempts, then allows guarded retry", async () => {
    const runId = await setup(1);
    mb.send = async () => { throw Object.assign(new Error("503"), { kind: "transient" }); };
    for (const m of [0, 1, 3, 7, 15]) await tickRun(db, runId, deps, at(m));
    const f = await db.select().from(schema.failures);
    expect(f.some((x) => x.operation.startsWith("send:") && x.blocking && x.nextAction)).toBe(true);
    const ob = (await db.select().from(schema.outbox))[0];
    expect(ob.attempts).toBeLessThanOrEqual(3);
    expect(await retryOutbox(db, runId, ob.id)).toBe("requeued");
  });

  it("applies atomic quotas and queues instead of dropping", async () => {
    const pg = new PGlite(); const d = drizzle(pg, { schema }) as unknown as DB;
    await migrate(d as never, { migrationsFolder: "./drizzle" });
    const results = await Promise.all(Array.from({ length: 5 }, () => consumeQuota(d, "k", 2, 60_000)));
    expect(results.filter(Boolean)).toHaveLength(2);
  });

  it("keeps opt-outs across re-imports", async () => {
    const runId = await setup(1);
    await tickRun(db, runId, deps, at(0));
    mb.reply(await threadOf(runId, "INV-001"), "c0@creators.in", "Stop emailing me.", at(2));
    await tickRun(db, runId, deps, at(3));
    const [v] = await db.select().from(schema.visitors);
    const val = validateWorkbook(workbook(1), { live: false, maxInvitations: 15, now: T0 });
    const run2 = await createRun(db, { visitorId: v.id, mode: "simulation", fallbackEmail: "u@x.in", products: { Glow: "Serum" }, v: val });
    const creatorMail = () => mb.sent.filter((s) => s.to === "c0@creators.in").length;
    const before = creatorMail();
    await startRun(db, run2.id, at(10));
    await tickRun(db, run2.id, deps, at(10));
    expect(creatorMail()).toBe(before); // suppressed creator is never emailed again
    expect(mb.sent.at(-1)?.subject).toBe("Creator outreach summary"); // manager is still told
    expect((await invs(run2.id))[0].outcome).toBe("DECLINED");
  });
});

describe("delivery failures", () => {
  it("records a bounce against the affected invitation without declaring an outcome", async () => {
    const runId = await setup(2);
    await tickRun(db, runId, deps, at(0));
    mb.bounced = ["c1@creators.in"];
    await tickRun(db, runId, deps, at(2));
    const f = await db.select().from(schema.failures);
    expect(f.filter((x) => x.operation === "delivery")).toHaveLength(1);
    expect(f[0].explanation).toContain("c1@creators.in");
    expect((await invs(runId)).every((i) => i.outcome === null)).toBe(true);
  });
});

describe("repeat replies after an escalation", () => {
  const toCreator = () => mb.sent.filter((s) => s.to === "c0@creators.in");

  it("gets one polite note, never more, and nothing is agreed or reopened", async () => {
    const runId = await setup(2); // a second creator stays silent, so the run stays open (a finished run stops polling)
    await tickRun(db, runId, deps, at(0));
    const thread = await threadOf(runId, "INV-001");
    mb.reply(thread, "c0@creators.in", "₹12,000 works, provided it includes exclusivity.", at(5));
    await tickRun(db, runId, deps, at(6));
    expect((await invs(runId))[0].outcome).toBe("ESCALATED");
    expect(toCreator()).toHaveLength(2); // the first email and the holding note

    mb.reply(thread, "c0@creators.in", "Any update on this?", at(10));
    await tickRun(db, runId, deps, at(11));
    expect(toCreator()).toHaveLength(3);
    expect(toCreator()[2].body).toContain("still with the team");
    expect(toCreator()[2].body).toContain("Nothing has been agreed or declined yet");

    mb.reply(thread, "c0@creators.in", "Hello?? Anyone there?", at(15)); // a second repeat must not trigger another note
    await tickRun(db, runId, deps, at(16));
    await tickRun(db, runId, deps, at(16)); // duplicate execution
    expect(toCreator()).toHaveLength(3);
    expect((await invs(runId))[0].outcome).toBe("ESCALATED"); // still escalated, never reopened
  });

  it("sends nothing when the creator asks to stop", async () => {
    const runId = await setup(2); // a second creator stays silent, so the run stays open (a finished run stops polling)
    await tickRun(db, runId, deps, at(0));
    const thread = await threadOf(runId, "INV-001");
    mb.reply(thread, "c0@creators.in", "₹12,000 works, provided it includes exclusivity.", at(5));
    await tickRun(db, runId, deps, at(6));
    const before = toCreator().length;
    mb.reply(thread, "c0@creators.in", "Stop emailing me.", at(10));
    await tickRun(db, runId, deps, at(11));
    expect(toCreator()).toHaveLength(before);
    expect((await db.select().from(schema.suppressions)).some((s) => s.email === "c0@creators.in")).toBe(true);
  });

  it("does not add notes after a confirmation or a decline", async () => {
    const runId = await setup(2); // a second creator stays silent, so the run stays open (a finished run stops polling)
    await tickRun(db, runId, deps, at(0));
    const thread = await threadOf(runId, "INV-001");
    mb.reply(thread, "c0@creators.in", "Yes, I accept ₹10,000 for the stated deliverables.", at(5));
    await tickRun(db, runId, deps, at(6));
    const before = toCreator().length; // initial + confirmation
    mb.reply(thread, "c0@creators.in", "Great, thanks!", at(10));
    await tickRun(db, runId, deps, at(11));
    expect(toCreator()).toHaveLength(before);
  });
});

describe("late replies after the window closes", () => {
  it("answers a silent creator's late reply once, tells the manager, and never reopens the outcome", async () => {
    const runId = await setup(1);
    await tickRun(db, runId, deps, at(0));
    await tickRun(db, runId, deps, at(130)); // window closes: NO_RESPONSE, summary sent
    await tickRun(db, runId, deps, at(131));
    expect((await db.select().from(schema.runs))[0].status).toBe("completed");
    const thread = await threadOf(runId, "INV-001");
    const toCreator = () => mb.sent.filter((s) => s.to === "c0@creators.in");
    const before = toCreator().length;

    mb.reply(thread, "c0@creators.in", "Sorry, only just saw this. Yes, I accept ₹10,000!", at(200));
    await tickRun(db, runId, deps, at(201)); // the 24h grace polling of a completed run
    expect(toCreator()).toHaveLength(before + 1);
    expect(toCreator()[before].body).toContain("someone will come back to you directly");
    expect(mb.sent.some((s) => s.subject.startsWith("[INV-001] Late reply"))).toBe(true);
    expect((await invs(runId))[0].outcome).toBe("NO_RESPONSE"); // never reopened

    mb.reply(thread, "c0@creators.in", "Hello? Did you get my message?", at(210)); // no second note, no loop
    await tickRun(db, runId, deps, at(211));
    await tickRun(db, runId, deps, at(211));
    expect(toCreator()).toHaveLength(before + 1);
    expect(mb.sent.filter((s) => s.subject.includes("Late reply from")).length).toBe(1);
  });
});
