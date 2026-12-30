import "./declarations.d.ts";
import type { Database as BunSqliteDatabase } from "bun:sqlite";

import * as Clock from "effect/Clock";
import { Digest } from "effect/crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import migration0000 from "../drizzle/0000_init.sql" with { type: "text" };
import migration0001 from "../drizzle/0001_brave_lilandra.sql" with { type: "text" };
import journal from "../drizzle/meta/_journal.json" with { type: "json" };
import { fsRemoveSafe } from "./config";
import { DatabaseMigrationError, resolveBackupDir } from "./errors";

const UTF8_ENCODER = new TextEncoder();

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

const sha256HexEffect = Effect.fnUntraced(function* (input: string) {
  const digest = yield* Digest.Digest;
  return yield* digest.digestHex(Digest.sha256, UTF8_ENCODER.encode(input));
});

/**
 * Resolves and validates embedded SQL migrations against Drizzle journal entries
 * using Effect `Digest` (`SHA-256`).
 *
 * @param entries - Journal entries from `drizzle/meta/_journal.json`.
 * @param sqlByTag - Map of migration tag names to embedded SQL strings.
 * @returns Effect producing parsed migrations with statements, timestamps, and SHA-256 hashes.
 */
export const resolveEmbeddedMigrationsEffect = Effect.fn(
  "db.resolveEmbeddedMigrations",
)(function* (
  entries: readonly JournalEntry[],
  sqlByTag: Readonly<Record<string, string>> = EMBEDDED_SQL_BY_TAG,
) {
  const resolved: EmbeddedMigration[] = [];
  for (const entry of entries) {
    const rawSql = Object.hasOwn(sqlByTag, entry.tag)
      ? sqlByTag[entry.tag]
      : undefined;
    if (typeof rawSql !== "string" || rawSql.trim().length === 0) {
      return yield* Effect.fail(
        new DatabaseMigrationError({
          message: `Missing embedded SQL migration for journal tag "${entry.tag}". Register the SQL import in packages/db/src/migrator.ts (EMBEDDED_SQL_BY_TAG).`,
        }),
      );
    }
    const hash = yield* sha256HexEffect(rawSql);
    resolved.push({
      statements: rawSql
        .split("--> statement-breakpoint")
        .filter((statement) => statement.trim().length > 0),
      folderMillis: entry.when,
      hash,
    });
  }
  return resolved;
});

/**
 * Resolves and validates embedded SQL migrations against Drizzle journal entries
 * as a Promise backed by `Digest.layerWebCrypto`.
 */
export async function resolveEmbeddedMigrations(
  entries: readonly JournalEntry[],
  sqlByTag: Readonly<Record<string, string>> = EMBEDDED_SQL_BY_TAG,
): Promise<readonly EmbeddedMigration[]> {
  return Effect.runPromise(
    resolveEmbeddedMigrationsEffect(entries, sqlByTag).pipe(
      Effect.provide(Digest.layerWebCrypto),
    ),
  );
}

let cachedEmbeddedMigrations: readonly EmbeddedMigration[] | null = null;

/**
 * Lazily computes and caches embedded migrations derived from `drizzle/meta/_journal.json`
 * via Effect `Digest.Digest` (`SHA-256`).
 */
export const getEmbeddedMigrationsEffect = Effect.fnUntraced(function* () {
  if (cachedEmbeddedMigrations !== null) {
    return cachedEmbeddedMigrations;
  }
  const resolved = yield* resolveEmbeddedMigrationsEffect(journal.entries).pipe(
    Effect.orDie,
  );
  cachedEmbeddedMigrations = resolved;
  return resolved;
});

const MAX_PRE_UPGRADE_BACKUPS = 5;
const BACKUP_SUFFIX = ".db";

const formatBackupPrefixEffect = Effect.fnUntraced(function* (rawName: string) {
  const dbStem = rawName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const nameHash = (yield* sha256HexEffect(rawName)).slice(0, 8);
  return `${dbStem}-${nameHash}-pre-upgrade-`;
});

export function hasUserTables(sqlite: BunSqliteDatabase): boolean {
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

export function hasMigrationsTable(sqlite: BunSqliteDatabase): boolean {
  const row = sqlite
    .query<{ found: number }, [string]>(
      "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
    )
    .get(DEFAULT_MIGRATIONS_TABLE);
  return row !== null;
}

function getAppliedMigrationHashes(
  sqlite: BunSqliteDatabase,
): ReadonlySet<string> {
  const rows = sqlite
    .query<{ hash: string }, []>(
      `SELECT hash FROM "${DEFAULT_MIGRATIONS_TABLE}"`,
    )
    .all();
  return new Set(rows.map((row) => row.hash));
}

function getMigrationState(
  sqlite: BunSqliteDatabase,
  migrations: readonly EmbeddedMigration[],
): {
  readonly hasMigrationsTable: boolean;
  readonly pending: readonly EmbeddedMigration[];
} {
  if (!hasUserTables(sqlite)) {
    return { hasMigrationsTable: false, pending: migrations };
  }
  if (!hasMigrationsTable(sqlite)) {
    return { hasMigrationsTable: false, pending: [] };
  }
  const appliedHashes = getAppliedMigrationHashes(sqlite);
  return {
    hasMigrationsTable: true,
    pending: migrations.filter(
      (migration) => !appliedHashes.has(migration.hash),
    ),
  };
}

/**
 * Prunes older pre-upgrade database snapshots for a specific source database filename,
 * keeping at most `keepCount` newest files.
 */
const prunePreUpgradeBackups = Effect.fnUntraced(function* (
  backupDir: string,
  prefix: string,
  keepCount: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = (yield* fs.readDirectory(backupDir))
    .filter((name) => name.startsWith(prefix) && name.endsWith(BACKUP_SUFFIX))
    .toSorted()
    .toReversed();

  for (const stale of entries.slice(keepCount)) {
    yield* fsRemoveSafe(path.join(backupDir, stale));
  }
});

/**
 * Creates a hot atomic SQLite snapshot via parameterized `VACUUM INTO ?` before applying
 * forward migrations, enforces `0o700` on `backups/` and `0o600` on the snapshot, and
 * retains the 5 most recent snapshots per source database filename.
 */
export const createPreUpgradeBackup = Effect.fn("db.createPreUpgradeBackup")(
  function* (sqlite: BunSqliteDatabase, dbPath: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const backupDir = resolveBackupDir(dbPath, path);
    yield* fs.makeDirectory(backupDir, { recursive: true, mode: 0o700 });
    yield* fs.chmod(backupDir, 0o700);
    const prefix = yield* formatBackupPrefixEffect(path.basename(dbPath));
    const nowMs = yield* Clock.currentTimeMillis;
    const timestamp = DateTime.formatIso(DateTime.makeUnsafe(nowMs)).replace(
      /[:.]/g,
      "-",
    );
    const monotonicSuffix = String(process.hrtime.bigint()).padStart(20, "0");
    const backupPath = path.join(
      backupDir,
      `${prefix}${timestamp}-${monotonicSuffix}-${process.pid}${BACKUP_SUFFIX}`,
    );
    yield* Effect.try({
      try: () => sqlite.run("VACUUM INTO ?;", [backupPath]),
      catch: (cause) =>
        new DatabaseMigrationError({
          message: `Failed to create pre-upgrade backup at "${backupPath}".`,
          cause,
        }),
    });
    yield* fs.chmod(backupPath, 0o600);
    yield* prunePreUpgradeBackups(backupDir, prefix, MAX_PRE_UPGRADE_BACKUPS);
    return backupPath;
  },
);

/**
 * Options for {@link initializeBaselineSchema}.
 */
export interface InitializeSchemaOptions<E = never, R = never> {
  /** Filesystem path of the database (used for `VACUUM INTO ?` hot backups). */
  readonly dbPath?: string;
  /** Optional pre-migration Effect hook (e.g., to reject migrations while a peer Daemon is live). */
  readonly beforeUpgrade?: Effect.Effect<void, E, R>;
}

/**
 * Applies pending embedded schema migrations inside an immediate transaction (`BEGIN IMMEDIATE`).
 *
 * @remarks
 * - Empty databases (zero user tables) receive all embedded migrations and create `__devtools_migrations`.
 * - Tracked databases with `__devtools_migrations` check applied migration SHA-256 hashes via a single
 *   read-only query, take a hot `VACUUM INTO ?` backup when upgrading, toggle `PRAGMA foreign_keys = OFF`
 *   outside `BEGIN IMMEDIATE`, verify `PRAGMA foreign_key_check` before commit, and restore `ON` in `finally`.
 */
export const initializeBaselineSchema = Effect.fn(
  "db.initializeBaselineSchema",
)(function* <E = never, R = never>(
  sqlite: BunSqliteDatabase,
  migrations?: readonly EmbeddedMigration[],
  options?: InitializeSchemaOptions<E, R>,
) {
  const effectiveMigrations =
    migrations ?? (yield* getEmbeddedMigrationsEffect());
  const initialState = getMigrationState(sqlite, effectiveMigrations);
  if (initialState.pending.length === 0) {
    return;
  }

  if (initialState.hasMigrationsTable) {
    if (options?.beforeUpgrade) {
      yield* options.beforeUpgrade;
    }
    if (
      options?.dbPath !== undefined &&
      options.dbPath.length > 0 &&
      options.dbPath !== ":memory:"
    ) {
      yield* createPreUpgradeBackup(sqlite, options.dbPath);
    }
  }

  sqlite.run("PRAGMA foreign_keys = OFF;");
  let fkViolationCount = 0;
  try {
    const applyImmediate = sqlite.transaction(() => {
      const state = getMigrationState(sqlite, effectiveMigrations);
      if (state.pending.length > 0) {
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
        for (const migration of state.pending) {
          for (const statement of migration.statements) {
            sqlite.run(statement);
          }
          insertStmt.run(migration.hash, migration.folderMillis);
        }
        const fkViolations = sqlite.query("PRAGMA foreign_key_check;").all();
        if (fkViolations.length > 0) {
          fkViolationCount = fkViolations.length;
          throw new DatabaseMigrationError({
            message: `Foreign key integrity check failed after migration (${fkViolations.length} violations).`,
          });
        }
      }
    });

    yield* Effect.try({
      try: () => {
        applyImmediate.immediate();
      },
      catch: (cause) =>
        fkViolationCount > 0 && Schema.is(DatabaseMigrationError)(cause)
          ? cause
          : new DatabaseMigrationError({
              message:
                cause instanceof Error
                  ? cause.message
                  : "SQLite migration transaction failed.",
              cause,
            }),
    });
  } finally {
    sqlite.run("PRAGMA foreign_keys = ON;");
  }
});
