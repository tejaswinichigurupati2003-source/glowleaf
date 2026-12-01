import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { google } from "googleapis";
import { getDb, schema } from "@/lib/db/client";
import { oauthClient } from "@/lib/adapters/gmail";
import { encrypt, verify } from "@/lib/security/crypto";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const back = (q: string) => NextResponse.redirect(new URL(`/owner?${q}`, req.url), 303);
  const state = req.nextUrl.searchParams.get("state") ?? "";
  const code = req.nextUrl.searchParams.get("code");
  const payload = verify(state);
  if (!payload || !code) return back("error=bad_state");
  const [, exp] = payload.split(".");
  const db = await getDb();
  const stored = (await db.select().from(schema.oauthStates).where(eq(schema.oauthStates.state, state)).limit(1))[0];
  if (!stored || Number(exp) < Date.now()) return back("error=expired");
  await db.delete(schema.oauthStates).where(eq(schema.oauthStates.state, state)); // single use

  try {
    const client = oauthClient();
    const { tokens } = await client.getToken(code);
    if (!tokens.refresh_token) return back("error=no_refresh_token");
    client.setCredentials(tokens);
    const profile = await google.gmail({ version: "v1", auth: client }).users.getProfile({ userId: "me" });
    const email = (profile.data.emailAddress ?? "").toLowerCase();
    const expected = process.env.GMAIL_EXPECTED_SENDER_EMAIL?.toLowerCase();
    if (!expected || email !== expected) return back("error=wrong_mailbox"); // never store a mailbox other than the expected sender
    const granted = tokens.scope ?? "";
    if (/gmail\.(modify)|mail\.google\.com/.test(granted)) return back("error=excess_scope");
    const row = { email, refreshTokenEnc: encrypt(tokens.refresh_token), scopes: granted, status: "connected" as const, updatedAt: new Date() };
    await db.insert(schema.gmailConnection).values({ id: "owner", ...row }).onConflictDoUpdate({ target: schema.gmailConnection.id, set: row });
    return back("connected=1");
  } catch {
    return back("error=exchange_failed");
  }
}
