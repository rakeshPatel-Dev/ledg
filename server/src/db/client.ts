import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { resolveDatabaseUrl } from "./connection-string.js";
import * as schema from "./schema.js";

/**
 * Postgres connection for the Supabase migration.
 *
 * `prepare: false` is required when DATABASE_URL points at Supavisor in
 * transaction mode (port 6543). Migrations use DIRECT_URL on port 5432.
 */
function resolveConnectionString(): string {
  const url = process.env.DATABASE_URL;
  if (url) return resolveDatabaseUrl(url);

  if (process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required in production");
  }

  // Local development fallback. Start a Postgres 16 container or `supabase
  // start` and override DATABASE_URL in server/.env.local when needed.
  return "postgresql://postgres:postgres@127.0.0.1:5432/ledg";
}

export const sql = postgres(resolveConnectionString(), {
  prepare: false,
  max: 10,
  connect_timeout: 10,
  idle_timeout: 20,
});

export const db = drizzle(sql, { schema });

/** The pooled client, or a transaction handle passed by `db.transaction`. */
export type Database = typeof db;
export type DatabaseTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type DatabaseExecutor = Database | DatabaseTransaction;

export async function checkDatabase(): Promise<boolean> {
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  await sql.end({ timeout: 5 });
}
