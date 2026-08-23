import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "..", "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const sqlite = new Database(path.join(DATA_DIR, "aster.db"));
sqlite.pragma("journal_mode = WAL");

export const db = drizzle(sqlite, { schema });

/**
 * Migrations run with foreign keys OFF, then the schema is checked before they
 * are turned back on for the lifetime of the process.
 *
 * SQLite cannot alter a table in place, so drizzle emits rebuilds: create
 * `__new_x`, copy the rows in, `DROP TABLE x`, rename. With foreign keys enabled
 * that DROP performs an implicit DELETE, which fires `ON DELETE CASCADE` and
 * takes every child row with it — dropping `receipts` would empty every price
 * you have ever recorded. Drizzle writes `PRAGMA foreign_keys=OFF` into those
 * migrations for exactly this reason, but the pragma is a no-op inside a
 * transaction and the migrator wraps everything in one, so it has to be set out
 * here instead.
 */
sqlite.pragma("foreign_keys = OFF");
migrate(db, { migrationsFolder: path.join(__dirname, "..", "..", "drizzle") });

// Rebuilds copy rows by hand, so verify no migration left an orphan behind
// rather than trusting it and re-enabling enforcement over broken data.
const violations = sqlite.pragma("foreign_key_check") as unknown[];
if (violations.length > 0) {
  console.error("foreign key violations after migration:", violations);
  throw new Error(`migration left ${violations.length} foreign key violation(s)`);
}
sqlite.pragma("foreign_keys = ON");
