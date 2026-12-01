import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/lib/db/client";
import { handle, json, ownedRun, sameOrigin } from "@/lib/server/http";
import { tickRun } from "@/lib/server/processor";
import { simDeps } from "@/lib/server/runtime";
import { runDetail } from "@/lib/server/detail";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reply"), inviteId: z.string().min(1).max(64), text: z.string().min(1).max(4000) }),
  z.object({ action: z.literal("advance"), minutes: z.number().int().min(1).max(180) }),
]);

/** Simulation controls on an isolated clock and mailbox. Rejected for live runs. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req)) return json({ error: "bad_origin" }, 403);
  const { id } = await ctx.params;
  return handle(async (db) => {
    const o = await ownedRun(db, req, id);
    if (!o) return json({ error: "not_found" }, 404);
    if (o.run.mode !== "simulation") return json({ error: "not_simulation" }, 409);
    if (!o.run.simClock || o.run.status === "uploaded") return json({ error: "not_started", message: "Start the simulation first." }, 409);
    const body = Body.safeParse(await req.json().catch(() => null));
    if (!body.success) return json({ error: "bad_request" }, 400);

    let clock = o.run.simClock;
    if (body.data.action === "advance") {
      clock = new Date(clock.getTime() + body.data.minutes * 60_000);
      await db.update(schema.runs).set({ simClock: clock }).where(eq(schema.runs.id, id));
    } else {
      const { inviteId, text } = body.data;
      const inv = (await db.select().from(schema.invitations).where(eq(schema.invitations.runId, id)))
        .find((i) => i.inviteId === inviteId);
      if (!inv?.gmailThreadId) return json({ error: "no_conversation", message: "That creator has not been contacted yet." }, 409);
      const run = (await db.select().from(schema.runs).where(eq(schema.runs.id, id)))[0];
      await simDeps(db, run).mailbox.reply(inv.gmailThreadId, inv.creatorEmail, text, clock);
    }
    const run = (await db.select().from(schema.runs).where(eq(schema.runs.id, id)))[0];
    await tickRun(db, id, simDeps(db, run), clock);
    return json(await runDetail(db, id));
  });
}
