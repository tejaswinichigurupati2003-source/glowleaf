import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { getDb, schema, DatabaseNotConfigured, type DB } from "../db/client";
import { sha256 } from "../security/crypto";
import { isOwner, openView } from "./owner";
import { visitorBySecret } from "./workspace";

const COOKIE = "gl_session";

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Mutations must come from this app, or from a non-browser client. Browsers always send Origin and
 * Sec-Fetch-Site on cross-site requests, so a request carrying neither cannot be a cross-site browser request
 * (CSRF). That lets scripts and test harnesses call the API while browser-based cross-site posts stay blocked.
 */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if (site === "cross-site") return false;
  if (!origin) return !site || site === "same-origin" || site === "none";
  try {
    const o = new URL(origin).host;
    const allowed = new Set([req.headers.get("host"), process.env.APP_URL ? new URL(process.env.APP_URL).host : null]);
    return allowed.has(o);
  } catch { return false; }
}

export const clientIpHash = (req: NextRequest) =>
  sha256(`${(req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim()}|${process.env.SESSION_SECRET ?? "dev"}`);

/** A device is identified by its cookie secret: the original browser, or one that joined via a workspace link. */
export async function visitorOf(db: DB, req: NextRequest) {
  const secret = req.cookies.get(COOKIE)?.value;
  return secret ? visitorBySecret(db, secret) : null;
}

/** Server-issued capability cookie: a random secret, stored only as a hash. */
export async function ensureVisitor(db: DB, req: NextRequest) {
  const existing = await visitorOf(db, req);
  if (existing) return { visitor: existing, cookie: null as string | null };
  const secret = randomBytes(32).toString("base64url");
  const [visitor] = await db.insert(schema.visitors).values({ secretHash: sha256(secret), ipHash: clientIpHash(req) }).returning();
  return { visitor, cookie: secret };
}

export function withCookie(res: NextResponse, secret: string | null) {
  if (secret) res.cookies.set(COOKIE, secret, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 30 });
  return res;
}

/** Wraps a handler: DB availability, error shaping. */
export async function handle(fn: (db: DB) => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await fn(await getDb());
  } catch (e) {
    if (e instanceof DatabaseNotConfigured) return json({ error: "database_not_configured", message: "The database is not configured." }, 503);
    console.error("route error", (e as Error).message);
    return json({ error: "internal", message: "Unexpected error. Please retry." }, 500);
  }
}

/** Load a run only if it belongs to the requesting visitor (no predictable-ID access). */
export async function ownedRun(db: DB, req: NextRequest, runId: string, access: "read" | "write" = "write") {
  const run = (await db.select().from(schema.runs).where(eq(schema.runs.id, runId)).limit(1))[0];
  if (!run) return null;
  // The Owner view can open any workspace's run; everyone else only their own.
  if (isOwner(req) || (access === "read" && openView())) {
    const visitor = (await db.select().from(schema.visitors).where(eq(schema.visitors.id, run.visitorId)).limit(1))[0];
    return visitor ? { run, visitor } : null;
  }
  const v = await visitorOf(db, req);
  return v && run.visitorId === v.id ? { run, visitor: v } : null;
}
