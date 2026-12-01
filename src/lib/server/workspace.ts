import { and, eq, gt, isNull } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { schema, type DB } from "../db/client";
import { sha256 } from "../security/crypto";

const { visitors, visitorSessions, workspaceLinks, runs } = schema;

export const LINK_TTL_MS = 15 * 60_000;
export const MAX_ACTIVE_LINKS = 5;

/** Resolve a device secret to its workspace: either the original browser or a device that joined later. */
export async function visitorBySecret(db: DB, secret: string) {
  const hash = sha256(secret);
  const direct = (await db.select().from(visitors).where(eq(visitors.secretHash, hash)).limit(1))[0];
  if (direct) return direct;
  const session = (await db.select().from(visitorSessions).where(eq(visitorSessions.secretHash, hash)).limit(1))[0];
  return session ? (await db.select().from(visitors).where(eq(visitors.id, session.visitorId)).limit(1))[0] ?? null : null;
}

/** Create a one-time link (15 minutes). Returns null when too many unused links are already outstanding. */
export async function createWorkspaceLink(db: DB, visitorId: string, grantsOwner = false, now = new Date()) {
  const active = await db.select({ h: workspaceLinks.tokenHash }).from(workspaceLinks)
    .where(and(eq(workspaceLinks.visitorId, visitorId), isNull(workspaceLinks.usedAt), gt(workspaceLinks.expiresAt, now)));
  if (active.length >= MAX_ACTIVE_LINKS) return null;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + LINK_TTL_MS);
  await db.insert(workspaceLinks).values({ tokenHash: sha256(token), visitorId, expiresAt, grantsOwner });
  return { token, expiresAt };
}

/**
 * Consume a link atomically (single use), attach a new device secret to the workspace, and keep any runs the
 * joining device had already created by moving them into the workspace. Returns null for an unknown, used or
 * expired link.
 */
export async function joinWorkspace(db: DB, token: string, currentVisitorId: string | null, now = new Date()) {
  const used = await db.update(workspaceLinks).set({ usedAt: now })
    .where(and(eq(workspaceLinks.tokenHash, sha256(token)), isNull(workspaceLinks.usedAt), gt(workspaceLinks.expiresAt, now)))
    .returning({ visitorId: workspaceLinks.visitorId, grantsOwner: workspaceLinks.grantsOwner });
  if (!used.length) return null;
  const target = used[0].visitorId;
  if (currentVisitorId && currentVisitorId !== target) {
    await db.update(runs).set({ visitorId: target }).where(eq(runs.visitorId, currentVisitorId));
  }
  const secret = randomBytes(32).toString("base64url");
  await db.insert(visitorSessions).values({ secretHash: sha256(secret), visitorId: target });
  return { secret, visitorId: target, grantsOwner: used[0].grantsOwner };
}
