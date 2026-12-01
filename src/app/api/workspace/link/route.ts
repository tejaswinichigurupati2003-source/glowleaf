import { NextRequest } from "next/server";
import { handle, json, sameOrigin, visitorOf } from "@/lib/server/http";
import { createWorkspaceLink, LINK_TTL_MS } from "@/lib/server/workspace";

export const runtime = "nodejs";

/** Creates a one-time link that lets another device open this workspace. The caller must already own it. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: "bad_origin" }, 403);
  return handle(async (db) => {
    const v = await visitorOf(db, req);
    if (!v) return json({ error: "no_workspace", message: "Create or upload a campaign first." }, 404);
    const link = await createWorkspaceLink(db, v.id);
    if (!link) return json({ error: "too_many_links", message: "Too many unused links. Use one, or wait for them to expire." }, 429);
    const base = (process.env.APP_URL || req.nextUrl.origin).replace(/\/$/, "");
    return json({ url: `${base}/join?t=${link.token}`, expiresAt: link.expiresAt, ttlMinutes: LINK_TTL_MS / 60_000 });
  });
}
