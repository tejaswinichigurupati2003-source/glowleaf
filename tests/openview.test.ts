import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { NextRequest } from "next/server";
import * as schema from "../src/lib/db/schema";
import type { DB } from "../src/lib/db/client";
import { sha256 } from "../src/lib/security/crypto";
import { ownedRun } from "../src/lib/server/http";
import { ownerToken } from "../src/lib/server/owner";

let db: DB; let runId: string;
const req = (cookie = "") => new NextRequest("https://x.example/api/runs", { headers: cookie ? { cookie } : {} });

beforeAll(async () => {
  process.env.SESSION_SECRET = "open-view-test-session-secret-0123456789";
  db = drizzle(new PGlite(), { schema }) as unknown as DB;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  const [v] = await db.insert(schema.visitors).values({ secretHash: sha256("creator-browser"), ipHash: "i" }).returning();
  [{ id: runId }] = await db.insert(schema.runs).values({ visitorId: v.id, mode: "live", fallbackEmail: "a@b.in", products: { C: "P" } }).returning();
});
afterEach(() => { delete process.env.OWNER_VIEW_OPEN; });

describe("open view: everyone can read, only the owner or the campaign's own browser can act", () => {
  it("is private by default: a stranger can neither read nor act", async () => {
    expect(await ownedRun(db, req(), runId, "read")).toBeNull();
    expect(await ownedRun(db, req(), runId, "write")).toBeNull();
  });

  it("with the setting on, a stranger can read but never act (no starting someone else's live outreach)", async () => {
    process.env.OWNER_VIEW_OPEN = "true";
    expect((await ownedRun(db, req(), runId, "read"))?.run.id).toBe(runId);
    expect(await ownedRun(db, req(), runId, "write")).toBeNull();
  });

  it("the campaign's own browser can always act", async () => {
    expect((await ownedRun(db, req("gl_session=creator-browser"), runId, "write"))?.run.id).toBe(runId);
  });

  it("the real owner can act on any campaign", async () => {
    expect((await ownedRun(db, req(`gl_owner=${ownerToken()}`), runId, "write"))?.run.id).toBe(runId);
  });

  it("only the exact value 'true' turns the open view on", async () => {
    for (const v of ["1", "TRUE", "yes", ""]) {
      process.env.OWNER_VIEW_OPEN = v;
      expect(await ownedRun(db, req(), runId, "read")).toBeNull();
    }
  });
});
