import { NextRequest } from "next/server";
import { ensureVisitor, handle, json, sameOrigin, visitorOf, withCookie } from "@/lib/server/http";
import { isOwner } from "@/lib/server/owner";
import { createWorkspaceLink, LINK_TTL_MS } from "@/lib/server/workspace";

export const runtime = "nodejs";

/** Creates a one-time link that lets another device open this workspace. The caller must already own it. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: "bad_origin" }, 403);
  return handle(async (db) => {
    const owner = isOwner(req);
    let v = await visitorOf(db, req);
    let cookie: string | null = null;
    if (!v && owner) ({ visitor: v, cookie } = await ensureVisitor(db, req)); // an unlocked owner can always create a link
    if (!v) return json({ error: "no_workspace", message: "Create or upload a campaign first." }, 404);
    const link = await createWorkspaceLink(db, v.id, owner);
    if (!link) return json({ error: "too_many_links", message: "Too many unused links. Use one, or wait for them to expire." }, 429);
    const base = (process.env.APP_URL || req.nextUrl.origin).replace(/\/$/, "");
    return withCookie(json({ url: `${base}/join?t=${link.token}`, expiresAt: link.expiresAt, ttlMinutes: LINK_TTL_MS / 60_000, grantsOwner: owner }), cookie);
  });
}
