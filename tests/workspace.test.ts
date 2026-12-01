import { describe, it, expect, beforeAll } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../src/lib/db/schema";
import type { DB } from "../src/lib/db/client";
import { sha256 } from "../src/lib/security/crypto";
import { createWorkspaceLink, joinWorkspace, visitorBySecret, LINK_TTL_MS, MAX_ACTIVE_LINKS } from "../src/lib/server/workspace";

let db: DB;
beforeAll(async () => {
  db = drizzle(new PGlite(), { schema }) as unknown as DB;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
});

const visitor = async (secret: string) =>
  (await db.insert(schema.visitors).values({ secretHash: sha256(secret), ipHash: "i" }).returning())[0];
const run = async (visitorId: string) =>
  (await db.insert(schema.runs).values({ visitorId, mode: "simulation", fallbackEmail: "a@b.in", products: { C: "P" } }).returning())[0];

describe("device links (no accounts)", () => {
  it("lets a second device open the same workspace, and the first device keeps working", async () => {
    const a = await visitor("device-a");
    const link = (await createWorkspaceLink(db, a.id))!;
    const joined = (await joinWorkspace(db, link.token, null))!;
    expect((await visitorBySecret(db, joined.secret))?.id).toBe(a.id);
    expect((await visitorBySecret(db, "device-a"))?.id).toBe(a.id);
    expect(await visitorBySecret(db, "someone-else")).toBeNull();
  });

  it("works exactly once", async () => {
    const a = await visitor("once-a");
    const link = (await createWorkspaceLink(db, a.id))!;
    expect(await joinWorkspace(db, link.token, null)).not.toBeNull();
    expect(await joinWorkspace(db, link.token, null)).toBeNull();
  });

  it("expires after 15 minutes", async () => {
    const a = await visitor("exp-a");
    const now = new Date("2026-12-01T10:00:00Z");
    const link = (await createWorkspaceLink(db, a.id, false, now))!;
    expect(link.expiresAt.getTime() - now.getTime()).toBe(LINK_TTL_MS);
    expect(await joinWorkspace(db, link.token, null, new Date(now.getTime() + LINK_TTL_MS + 1000))).toBeNull();
    expect(await joinWorkspace(db, link.token, null, new Date(now.getTime() + 60_000))).not.toBeNull(); // still valid inside the window
  });

  it("rejects unknown tokens and stores only hashes", async () => {
    expect(await joinWorkspace(db, "not-a-real-token-not-a-real-token", null)).toBeNull();
    const a = await visitor("hash-a");
    const link = (await createWorkspaceLink(db, a.id))!;
    const rows = await db.select().from(schema.workspaceLinks).where(eq(schema.workspaceLinks.visitorId, a.id));
    expect(rows.some((r) => r.tokenHash === link.token)).toBe(false);
    expect(rows[0].tokenHash).toBe(sha256(link.token));
  });

  it("carries owner rights only when the link was created from an unlocked Owner view", async () => {
    const a = await visitor("own-a");
    const plain = (await joinWorkspace(db, (await createWorkspaceLink(db, a.id))!.token, null))!;
    const owner = (await joinWorkspace(db, (await createWorkspaceLink(db, a.id, true))!.token, null))!;
    expect(plain.grantsOwner).toBe(false);
    expect(owner.grantsOwner).toBe(true);
  });

  it("caps outstanding unused links", async () => {
    const a = await visitor("cap-a");
    for (let i = 0; i < MAX_ACTIVE_LINKS; i++) expect(await createWorkspaceLink(db, a.id)).not.toBeNull();
    expect(await createWorkspaceLink(db, a.id)).toBeNull();
  });

  it("keeps campaigns a joining device already created by moving them into the workspace", async () => {
    const home = await visitor("home");
    const phone = await visitor("phone-before-joining");
    const homeRun = await run(home.id);
    const phoneRun = await run(phone.id);
    const link = (await createWorkspaceLink(db, home.id))!;
    await joinWorkspace(db, link.token, phone.id);
    const owned = await db.select().from(schema.runs).where(eq(schema.runs.visitorId, home.id));
    expect(owned.map((r) => r.id).sort()).toEqual([homeRun.id, phoneRun.id].sort());
  });
});
