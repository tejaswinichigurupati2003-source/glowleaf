import { NextRequest } from "next/server";
import { z } from "zod";
import { clientIpHash, handle, json, sameOrigin } from "@/lib/server/http";
import { clearOwnerCookie, isOwner, setOwnerCookie } from "@/lib/server/owner";
import { consumeQuota } from "@/lib/server/outbox";
import { safeEqual } from "@/lib/security/crypto";

export const runtime = "nodejs";
const Body = z.object({ secret: z.string().min(1).max(500) });

export async function GET(req: NextRequest) {
  return json({ owner: isOwner(req) });
}

/** Unlock the Owner view on this device with the owner secret. Attempts are rate limited per client. */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: "bad_origin" }, 403);
  return handle(async (db) => {
    const expected = process.env.OWNER_SETUP_SECRET;
    if (!expected || !process.env.SESSION_SECRET) return json({ error: "not_configured", message: "Owner view is not configured on this server." }, 503);
    const hour = new Date().toISOString().slice(0, 13);
    if (!(await consumeQuota(db, `owner_login:${clientIpHash(req)}:${hour}`, 10, 3_600_000)))
      return json({ error: "too_many_attempts", message: "Too many attempts. Try again in an hour." }, 429);
    const body = Body.safeParse(await req.json().catch(() => null));
    if (!body.success) return json({ error: "bad_request" }, 400);
    if (!safeEqual(body.data.secret, expected)) return json({ error: "denied", message: "That secret was not accepted." }, 401);
    return setOwnerCookie(json({ owner: true }));
  });
}

/** Lock the Owner view on this device again. */
export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: "bad_origin" }, 403);
  return clearOwnerCookie(json({ owner: false }));
}
