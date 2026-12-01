import { NextRequest } from "next/server";
import { handle, json, ownedRun } from "@/lib/server/http";
import { runDetail } from "@/lib/server/detail";

export const runtime = "nodejs";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handle(async (db) => {
    const o = await ownedRun(db, req, id, "read");
    if (!o) return json({ error: "not_found" }, 404); // same response for missing and foreign runs
    const canAct = !!(await ownedRun(db, req, id, "write")); // open view is read-only for anyone but the owner or the run's own browser
    return json({ ...(await runDetail(db, id)), canAct });
  });
}
