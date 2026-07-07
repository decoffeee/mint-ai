import {
  Migrator,
  type Migration,
  type MigrationProvider,
} from "kysely/migration";
import { getDb, closeDb } from "./index";
import * as m001 from "./migrations/001_initial";
import "dotenv/config";

/**
 * Migration runner. Migrations are registered in-code (not via
 * FileMigrationProvider) so they resolve cleanly under tsx.
 *
 * Usage: tsx src/db/migrate.ts [up|down|latest]   (default: latest)
 */
const migrations: Record<string, Migration> = {
  "001_initial": m001,
};

const provider: MigrationProvider = {
  async getMigrations() {
    return migrations;
  },
};

async function main() {
  const direction = process.argv[2] ?? "latest";
  const db = getDb();
  const migrator = new Migrator({ db, provider });

  const { error, results } =
    direction === "down"
      ? await migrator.migrateDown()
      : await migrator.migrateToLatest();

  for (const r of results ?? []) {
    // eslint-disable-next-line no-console
    console.log(`${r.status.padEnd(9)} ${r.migrationName}`);
  }

  await closeDb();

  if (error) {
    // eslint-disable-next-line no-console
    console.error("Migration failed:", error);
    process.exit(1);
  }
}

main();
