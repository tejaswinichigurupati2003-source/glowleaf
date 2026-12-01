import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import type { PgDatabase } from "drizzle-orm/pg-core";
import * as schema from "./schema";

/** Both the Neon driver and PGlite (local/tests) satisfy this, so business code is driver-agnostic and transactional. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DB = PgDatabase<any, typeof schema>;

let _db: Promise<DB> | null = null;

export class DatabaseNotConfigured extends Error {
  constructor() { super("DATABASE_URL is not configured"); }
}

/**
 * Production uses Neon via DATABASE_URL. For local development and browser tests only,
 * GLOWLEAF_LOCAL_DB=1 selects an embedded Postgres (never used when DATABASE_URL is set).
 */
export function getDb(): Promise<DB> {
  return (_db ??= (async () => {
    if (process.env.DATABASE_URL) {
      return drizzle(new Pool({ connectionString: process.env.DATABASE_URL }), { schema }) as unknown as DB;
    }
    if (process.env.GLOWLEAF_LOCAL_DB === "1") {
      const { PGlite } = await import("@electric-sql/pglite");
      const { drizzle: pg } = await import("drizzle-orm/pglite");
      const { migrate } = await import("drizzle-orm/pglite/migrator");
      const d = pg(new PGlite(process.env.GLOWLEAF_LOCAL_DB_DIR), { schema }) as unknown as DB;
      await migrate(d as never, { migrationsFolder: "./drizzle" });
      return d;
    }
    throw new DatabaseNotConfigured();
  })().catch((e) => { _db = null; throw e; }));
}
export { schema };
