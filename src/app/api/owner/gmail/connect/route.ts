import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { getDb } from "@/lib/db/client";
import { schema } from "@/lib/db/client";
import { GMAIL_SCOPES, oauthClient } from "@/lib/adapters/gmail";
import { safeEqual, sign } from "@/lib/security/crypto";

export const runtime = "nodejs";

/** Owner-only: the setup secret gates starting the OAuth flow. Public visitors cannot connect or manage mailboxes. */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const given = String(form?.get("secret") ?? "");
  const secret = process.env.OWNER_SETUP_SECRET;
  const back = (q: string) => NextResponse.redirect(new URL(`/owner?${q}`, req.url), 303);
  if (!secret || !process.env.GOOGLE_CLIENT_ID || !process.env.SESSION_SECRET) return back("error=not_configured");
  if (!safeEqual(given, secret)) return back("error=denied");
  const state = sign(`${randomBytes(16).toString("hex")}.${Date.now() + 10 * 60_000}`);
  await (await getDb()).insert(schema.oauthStates).values({ state, expiresAt: new Date(Date.now() + 10 * 60_000) });
  const url = oauthClient().generateAuthUrl({
    access_type: "offline", prompt: "consent", scope: GMAIL_SCOPES, state,
    login_hint: process.env.GMAIL_EXPECTED_SENDER_EMAIL, include_granted_scopes: false,
  });
  return NextResponse.redirect(url, 303);
}
