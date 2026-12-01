import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, json, sameOrigin, visitorOf, withCookie } from "@/lib/server/http";
import { joinWorkspace } from "@/lib/server/workspace";
import { setOwnerCookie } from "@/lib/server/owner";

export const runtime = "nodejs";
const Body = z.object({ token: z.string().min(20).max(200) });

/** Joins this device to a workspace using a one-time link. Anything this device already created moves with it. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: "bad_origin" }, 403);
  return handle(async (db) => {
    const body = Body.safeParse(await req.json().catch(() => null));
    if (!body.success) return json({ error: "bad_request" }, 400);
    const current = await visitorOf(db, req);
    const joined = await joinWorkspace(db, body.data.token, current?.id ?? null);
    // Same answer for unknown, used and expired links, so links cannot be probed.
    if (!joined) return json({ error: "link_invalid", message: "This link has expired or was already used. Create a new one on your other device." }, 410);
    const res = withCookie(json({ ok: true, owner: joined.grantsOwner }), joined.secret);
    return joined.grantsOwner ? setOwnerCookie(res) : res; // a link made from an unlocked Owner view unlocks this device too
  });
}
