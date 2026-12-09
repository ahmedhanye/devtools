import "./declarations.d.ts";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import type { Database } from "bun:sqlite";
import { resolveBackupDir } from "./errors";
import migration0000 from "../drizzle/0000_init.sql" with { type: "text" };
import migration0001 from "../drizzle/0001_brave_lilandra.sql" with { type: "text" };
import journal from "../drizzle/meta/_journal.json" with { type: "json" };

/**
 * Minimal Drizzle migration journal entry metadata.
 */
export interface JournalEntry {
  /** Migration tag matching the SQL filename stem (for example, `"0000_init"`). */
  readonly tag: string;
  /** Epoch millisecond timestamp recorded by `drizzle-kit generate`. */
  readonly when: number;
}

/**
 * Parsed embedded SQL migration ready for execution inside a SQLite transaction.
 */
export interface EmbeddedMigration {
  /** Ordered SQL DDL statements split on Drizzle statement breakpoints. */
  readonly statements: readonly string[];
  /** Creation timestamp from the migration journal. */
  readonly folderMillis: number;
  /** Lowercase SHA-256 hex digest of the raw SQL migration file. */
  readonly hash: string;
}

const DEFAULT_MIGRATIONS_TABLE = "__devtools_migrations";

/**
 * Static map of embedded SQL migration payloads keyed by Drizzle journal tag.
 */
export const EMBEDDED_SQL_BY_TAG: Readonly<Record<string, string>> = {
  "0000_init": migration0000,
  "0001_brave_lilandra": migration0001,
};

/**
 * Resolves and validates embedded SQL migrations against Drizzle journal entries.
 *
 * @param entries - Journal entries from `drizzle/meta/_journal.json`.
 * @param sqlByTag - Map of migration tag names to embedded SQL strings.
 * @returns Parsed migration definitions with statements, timestamps, and SHA-256 hashes.
 * @throws {Error} When any journal entry tag is missing or maps to empty SQL.
 */
export function resolveEmbeddedMigrations(
  entries: readonly JournalEntry[],
  sqlByTag: Readonly<Record<string, string>> = EMBEDDED_SQL_BY_TAG,
): readonly EmbeddedMigration[] {
  return entries.map((entry) => {
    const rawSql = Object.hasOwn(sqlByTag, entry.tag)
      ? sqlByTag[entry.tag]
      : undefined;
    if (typeof rawSql !== "string" || rawSql.trim().length === 0) {
      throw new Error(
        `Missing embedded SQL migration for journal tag "${entry.tag}". Register the SQL import in packages/db/src/migrator.ts (EMBEDDED_SQL_BY_TAG).`,
      );
    }
    return {
      statements: rawSql
        .split("--> statement-breakpoint")
        .filter((statement) => statement.trim().length > 0),
      folderMillis: entry.when,
      hash: createHash("sha256").update(rawSql).digest("hex"),
    };
  });
}

export const EMBEDDED_MIGRATIONS: readonly EmbeddedMigration[] =
  resolveEmbeddedMigrations(journal.entries);

const MAX_PRE_UPGRADE_BACKUPS = 5;
const BACKUP_SUFFIX = ".db";
let backupSeq = 0;

function formatBackupPrefix(dbPath: string): string {
  const rawName = basename(dbPath);
  const dbStem = rawName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const nameHash = createHash("sha256")
    .update(rawName)
    .digest("hex")
    .slice(0, 8);
  return `${dbStem}-${nameHash}-pre-upgrade-`;
}

export function hasUserTables(sqlite: Database): boolean {
  const row = sqlite
    .query(
      "SELECT count(*) as count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .get();
  return (
    typeof row === "object" &&
    row !== null &&
    "count" in row &&
    Number(row.count) > 0
  );
}

export function hasMigrationsTable(sqlite: Database): boolean {
  const row = sqlite
    .query<{ found: number }, [string]>(
      "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
    )
    .get(DEFAULT_MIGRATIONS_TABLE);
  return row !== null;
}

function getAppliedMigrationHashes(sqlite: Database): ReadonlySet<string> {
  const rows = sqlite
    .query<{ hash: string }, []>(
      `SELECT hash FROM "${DEFAULT_MIGRATIONS_TABLE}"`,
    )
    .all();
  return new Set(rows.map((row) => row.hash));
}

function getPendingMigrations(
  sqlite: Database,
  migrations: readonly EmbeddedMigration[],
): readonly EmbeddedMigration[] {
  if (!hasUserTables(sqlite)) {
    return migrations;
  }
  if (!hasMigrationsTable(sqlite)) {
    return [];
  }
  const appliedHashes = getAppliedMigrationHashes(sqlite);
  return migrations.filter((migration) => !appliedHashes.has(migration.hash));
}

/**
 * Prunes older pre-upgrade database snapshots for a specific source database filename,
 * keeping at most `keepCount` newest files.
 */
function prunePreUpgradeBackups(
  backupDir: string,
  prefix: string,
  keepCount: number,
): void {
  const entries = readdirSync(backupDir)
    .filter((name) => name.startsWith(prefix) && name.endsWith(BACKUP_SUFFIX))
    .toSorted()
    .toReversed();

  for (const stale of entries.slice(keepCount)) {
    try {
      unlinkSync(join(backupDir, stale));
    } catch {
      // Ignore concurrent cleanup races.
    }
  }
}

/**
 * Creates a hot atomic SQLite snapshot via `VACUUM INTO` before applying forward migrations,
 * enforces `0o700` on `backups/` and `0o600` on the snapshot, and retains the 5 most recent
 * snapshots per source database filename.
 *
 * @param sqlite - Open `bun:sqlite` connection.
 * @param dbPath - Target filesystem database path.
 * @returns Absolute path to the created backup snapshot.
 */
export function createPreUpgradeBackup(
  sqlite: Database,
  dbPath: string,
): string {
  const backupDir = resolveBackupDir(dbPath);
  mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  chmodSync(backupDir, 0o700);
  const prefix = formatBackupPrefix(dbPath);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = join(
    backupDir,
    `${prefix}${timestamp}-${process.pid}-${String(++backupSeq).padStart(4, "0")}${BACKUP_SUFFIX}`,
  );
  const escaped = backupPath.replace(/'/g, "''");
  sqlite.run(`VACUUM INTO '${escaped}';`);
  chmodSync(backupPath, 0o600);
  prunePreUpgradeBackups(backupDir, prefix, MAX_PRE_UPGRADE_BACKUPS);
  return backupPath;
}

/**
 * Options for {@link initializeBaselineSchema}.
 */
export interface InitializeSchemaOptions {
  /** Filesystem path of the database (used for `VACUUM INTO` hot backups). */
  readonly dbPath?: string;
  /** Optional pre-migration hook (e.g., to reject migrations while Daemon is live). */
  readonly beforeUpgrade?: () => void;
}

/**
 * Applies pending embedded schema migrations inside an immediate transaction (`BEGIN IMMEDIATE`).
 *
 * @remarks
 * - Empty databases (zero user tables) receive all embedded migrations and create `__devtools_migrations`.
 * - Tracked databases with `__devtools_migrations` check applied migration SHA-256 hashes via a fast
 *   read-only query, take a hot `VACUUM INTO` backup when upgrading, toggle `PRAGMA foreign_keys = OFF`
 *   outside `BEGIN IMMEDIATE`, verify `PRAGMA foreign_key_check` before commit, and restore `ON` in `finally`.
 *
 * @param sqlite - Open `bun:sqlite` database connection.
 * @param migrations - Ordered embedded migrations to apply.
 * @param options - Optional filesystem path and pre-upgrade guard hook.
 */
export function initializeBaselineSchema(
  sqlite: Database,
  migrations: readonly EmbeddedMigration[] = EMBEDDED_MIGRATIONS,
  options?: InitializeSchemaOptions,
): void {
  const initialPending = getPendingMigrations(sqlite, migrations);
  if (initialPending.length === 0) {
    return;
  }

  const isUpgrade = hasMigrationsTable(sqlite);
  if (isUpgrade) {
    options?.beforeUpgrade?.();
    if (options?.dbPath && options.dbPath !== ":memory:") {
      createPreUpgradeBackup(sqlite, options.dbPath);
    }
  }

  sqlite.run("PRAGMA foreign_keys = OFF;");
  try {
    const applyImmediate = sqlite.transaction(() => {
      const pending = getPendingMigrations(sqlite, migrations);
      if (pending.length > 0) {
        sqlite.run(`
          CREATE TABLE IF NOT EXISTS "${DEFAULT_MIGRATIONS_TABLE}" (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            hash text NOT NULL,
            created_at numeric
          )
        `);
        const insertStmt = sqlite.query(
          `INSERT INTO "${DEFAULT_MIGRATIONS_TABLE}" ("hash", "created_at") VALUES (?, ?)`,
        );
        for (const migration of pending) {
          for (const statement of migration.statements) {
            sqlite.run(statement);
          }
          insertStmt.run(migration.hash, migration.folderMillis);
        }
        const fkViolations = sqlite.query("PRAGMA foreign_key_check;").all();
        if (fkViolations.length > 0) {
          throw new Error(
            `Foreign key integrity check failed after migration (${fkViolations.length} violations).`,
          );
        }
      }
    });

    applyImmediate.immediate();
  } finally {
    sqlite.run("PRAGMA foreign_keys = ON;");
  }
}
