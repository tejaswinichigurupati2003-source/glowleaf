import { NextRequest, NextResponse } from "next/server";
import { sign, verify } from "../security/crypto";

const COOKIE = "gl_owner";
export const OWNER_TTL_MS = 30 * 24 * 60 * 60_000;

/** Signed, expiring marker that this device has unlocked the Owner view. Never stores the secret itself. */
export const ownerToken = (now = Date.now()) => sign(`owner.${now + OWNER_TTL_MS}`);

export function isOwner(req: NextRequest, now = Date.now()): boolean {
  const raw = req.cookies.get(COOKIE)?.value;
  if (!raw) return false;
  let payload: string | null = null;
  try { payload = verify(raw); } catch { return false; } // SESSION_SECRET not configured
  if (!payload) return false;
  const [tag, exp] = payload.split(".");
  return tag === "owner" && Number(exp) > now;
}

/**
 * Optional deployment setting. When OWNER_VIEW_OPEN=true every visitor can READ every campaign (read-only).
 * Acting on a campaign (start, retry, simulate) still needs the real owner or the campaign's own browser.
 * Off by default: campaigns contain creator emails and fees.
 */
export const openView = () => process.env.OWNER_VIEW_OPEN === "true";

const base = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/" };

export function setOwnerCookie(res: NextResponse) {
  res.cookies.set(COOKIE, ownerToken(), { ...base, maxAge: OWNER_TTL_MS / 1000 });
  return res;
}
export function clearOwnerCookie(res: NextResponse) {
  res.cookies.set(COOKIE, "", { ...base, maxAge: 0 });
  return res;
}
