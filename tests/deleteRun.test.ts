import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/lib/db/schema";
import type { DB } from "../src/lib/db/client";

async function seed(db: DB, visitorId: string, campaign: string) {
  const [run] = await db.insert(schema.runs).values({ visitorId, mode: "live", status: "running", fallbackEmail: "a@b.in", products: { [campaign]: "P" } }).returning();
  const [inv] = await db.insert(schema.invitations).values({
    runId: run.id, inviteId: "INV-001", creatorId: "C1", creatorName: "Riya", creatorEmail: `riya-${campaign}@x.in`, campaign, product: "P",
    deliverables: "1 Reel", postDeadline: "2030-01-01", managerEmail: "m@b.in", standardPaise: 1000000, maxPaise: 1400000, state: {},
  }).returning();
  await db.insert(schema.messages).values({ invitationId: inv.id, direction: "outbound", kind: "initial", subject: "s", body: "b" });
  await db.insert(schema.outbox).values({ runId: run.id, invitationId: inv.id, purpose: "creator", idempotencyKey: `${run.id}:k`, toEmail: "riya@x.in", subject: "s", body: "b" });
  await db.insert(schema.failures).values({ runId: run.id, operation: "poll", explanation: "e", nextAction: "n", correlationId: "c" });
  await db.insert(schema.events).values({ runId: run.id, type: "t" });
  await db.insert(schema.simMail).values({ runId: run.id, threadId: "t", direction: "sent", messageId: "m", subject: "s", body: "b", at: new Date() });
  return run.id;
}
const count = async (db: DB, t: Parameters<DB["select"]>[0] extends never ? never : any, runId?: string) => // eslint-disable-line @typescript-eslint/no-explicit-any
  (await db.select().from(t)).filter((r: any) => !runId || r.runId === runId).length; // eslint-disable-line @typescript-eslint/no-explicit-any

describe("deleting a campaign", () => {
  it("removes everything that belongs to it, and nothing else", async () => {
    const db = drizzle(new PGlite(), { schema }) as unknown as DB;
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    const [v] = await db.insert(schema.visitors).values({ secretHash: "h", ipHash: "i" }).returning();
    const doomed = await seed(db, v.id, "Doomed");
    const kept = await seed(db, v.id, "Kept");
    await db.insert(schema.suppressions).values({ email: "riya-Doomed@x.in", reason: "opt-out" });

    await db.delete(schema.runs).where(eq(schema.runs.id, doomed));

    for (const t of [schema.invitations, schema.outbox, schema.failures, schema.events, schema.simMail]) {
      expect(await count(db, t, doomed), "child rows of the deleted run").toBe(0);
      expect(await count(db, t, kept), "the other campaign is untouched").toBe(1);
    }
    expect((await db.select().from(schema.messages)).length).toBe(1); // only the kept campaign's message remains
    expect((await db.select().from(schema.runs)).map((r) => r.id)).toEqual([kept]);
    expect((await db.select().from(schema.suppressions)).length).toBe(1); // opt-outs survive so creators stay suppressed
  });
});
