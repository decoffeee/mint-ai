import { Kysely, PostgresDialect } from "kysely";
import { Pool, types as pgTypes } from "pg";
import { envVar } from "@/shared/env";
import { logger } from "@/shared/logging";
import type { Database } from "./schema";

// Parse int8/bigint (OID 20) as a JS number. Our bigint columns (run_events.seq,
// session_messages.id) stay well within Number.MAX_SAFE_INTEGER, and this keeps
// the schema types (number) accurate at runtime.
pgTypes.setTypeParser(20, (v) => (v === null ? null : Number(v)));

let pool: Pool | null = null;
let db: Kysely<Database> | null = null;

function connectionString(): string {
  const url = envVar("DATABASE_URL");
  if (!url) {
    throw new Error(
      "Missing env: MINT_DATABASE_URL (e.g. postgresql://user@localhost:5432/mint_ai)",
    );
  }
  return url;
}

/** Singleton Kysely instance backed by a pg Pool. */
export function getDb(): Kysely<Database> {
  if (!db) {
    pool = new Pool({ connectionString: connectionString() });
    pool.on("error", (err) =>
      logger.error({ event: "pg.pool.error", err }, "Postgres pool error"),
    );
    db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
    logger.info({ event: "pg.connected" }, "Postgres connected");
  }
  return db;
}

/** Close the pool (graceful shutdown / test teardown). */
export async function closeDb(): Promise<void> {
  if (db) {
    await db.destroy(); // also ends the underlying pool
    db = null;
    pool = null;
    logger.info({ event: "pg.closed" }, "Postgres pool closed");
  }
}
