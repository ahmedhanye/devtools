import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  statSync,
  type Stats,
} from "node:fs";
import { dirname } from "node:path";
import { Database } from "bun:sqlite";
import { canonicalizeExistingPath } from "./config";
import { DatabaseCompatibilityError } from "./errors";
import {
  EMBEDDED_MIGRATIONS,
  hasMigrationsTable,
  hasUserTables,
  type EmbeddedMigration,
} from "./migrator";

/**
 * Declarative database access mode declared by CLI commands and preflight checks.
 */
export type DatabaseAccessMode = "none" | "read" | "read-write";

/**
 * Side-effect-free classification of a SQLite database path.
 */
export type DatabaseInspectionStatus =
  | "missing"
  | "empty"
  | "current"
  | "outdated"
  | "newer"
  | "foreign"
  | "diverged"
  | "corrupt"
  | "path_error"
  | "locked"
  | "unwritable";

/**
 * Structured result returned by {@link inspectDatabase}.
 */
export interface DatabaseInspectionResult {
  readonly status: DatabaseInspectionStatus;
  readonly path: string;
  readonly pendingCount: number;
  readonly appliedCount: number;
  readonly writable: boolean;
  readonly message?: string;
}

/**
 * Options for {@link inspectDatabase}.
 */
export interface InspectDatabaseOptions {
  /** Resolved SQLite path or `":memory:"`. */
  readonly path: string;
  /** Intended access mode (`"read"` or `"read-write"`). Defaults to `"read"`. */
  readonly mode?: Exclude<DatabaseAccessMode, "none">;
  /** Optional override of embedded migrations for testing. */
  readonly migrations?: readonly EmbeddedMigration[];
}

function getErrorCode(err: unknown): string {
  const code: unknown = Reflect.get(Object(err), "code");
  return typeof code === "string" ? code : "";
}

function getSqliteErrno(err: unknown): number | undefined {
  const raw = Number(Reflect.get(Object(err), "errno"));
  return Number.isFinite(raw) ? raw : undefined;
}

function isWritablePath(targetPath: string): boolean {
  try {
    accessSync(targetPath, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function findNearestExistingAncestor(targetPath: string): string {
  let current = dirname(targetPath);
  while (!existsSync(current) && current !== dirname(current)) {
    current = dirname(current);
  }
  return current;
}

function isLockError(
  errno: number | undefined,
  code: string,
  msg: string,
): boolean {
  return (
    errno === 5 ||
    errno === 6 ||
    code === "SQLITE_BUSY" ||
    code === "SQLITE_LOCKED" ||
    /database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(msg)
  );
}

function isReadonlyError(
  errno: number | undefined,
  code: string,
  msg: string,
): boolean {
  return (
    errno === 1544 ||
    code === "SQLITE_READONLY_DIRECTORY" ||
    code === "SQLITE_READONLY" ||
    code === "EACCES" ||
    /readonly/i.test(msg)
  );
}

function classifySqliteOpenError(
  err: unknown,
  path: string,
  writable: boolean,
): DatabaseInspectionResult {
  const errno = getSqliteErrno(err);
  const code = getErrorCode(err);
  const msg = err instanceof Error ? err.message : String(err);

  if (isLockError(errno, code, msg)) {
    return {
      status: "locked",
      path,
      pendingCount: 0,
      appliedCount: 0,
      writable,
      message: `Database "${path}" is locked by another process.`,
    };
  }

  if (isReadonlyError(errno, code, msg)) {
    return {
      status: "unwritable",
      path,
      pendingCount: 0,
      appliedCount: 0,
      writable: false,
      message: `Database directory for "${path}" is not writable for SQLite WAL operations.`,
    };
  }

  return {
    status: "corrupt",
    path,
    pendingCount: 0,
    appliedCount: 0,
    writable,
    message: `Database "${path}" is corrupted or not a valid SQLite file (${msg}).`,
  };
}

function classifyAppliedHashes(
  appliedHashes: readonly string[],
  migrations: readonly EmbeddedMigration[],
  path: string,
  writable: boolean,
): DatabaseInspectionResult {
  if (appliedHashes.length === 0) {
    return {
      status: "diverged",
      path,
      pendingCount: 0,
      appliedCount: 0,
      writable,
      message: `Database "${path}" has an empty __devtools_migrations table alongside user tables.`,
    };
  }

  const embeddedHashes = migrations.map((m) => m.hash);
  const embeddedSet = new Set(embeddedHashes);
  const appliedSet = new Set(appliedHashes);

  if (appliedSet.size !== appliedHashes.length) {
    return {
      status: "diverged",
      path,
      pendingCount: 0,
      appliedCount: appliedHashes.length,
      writable,
      message: `Database "${path}" contains duplicate migration hashes.`,
    };
  }

  const allKnownPresent = embeddedHashes.every((hash) => appliedSet.has(hash));
  const hasUnknownHashes = appliedHashes.some((hash) => !embeddedSet.has(hash));

  if (hasUnknownHashes) {
    if (allKnownPresent) {
      return {
        status: "newer",
        path,
        pendingCount: 0,
        appliedCount: appliedHashes.length,
        writable,
        message: `Database "${path}" was created by a newer version of devtools (${appliedHashes.length} migrations vs ${migrations.length} known).`,
      };
    }
    return {
      status: "diverged",
      path,
      pendingCount: 0,
      appliedCount: appliedHashes.length,
      writable,
      message: `Database "${path}" contains unrecognized migration history.`,
    };
  }

  if (allKnownPresent) {
    return {
      status: "current",
      path,
      pendingCount: 0,
      appliedCount: appliedHashes.length,
      writable,
    };
  }

  return {
    status: "outdated",
    path,
    pendingCount: embeddedHashes.length - appliedSet.size,
    appliedCount: appliedHashes.length,
    writable,
  };
}

function inspectMissingPath(
  path: string,
  mode: Exclude<DatabaseAccessMode, "none">,
  migrations: readonly EmbeddedMigration[],
): DatabaseInspectionResult {
  const ancestor = findNearestExistingAncestor(path);
  const dirWritable = ancestor ? isWritablePath(ancestor) : false;
  if (mode === "read-write" && !dirWritable) {
    return {
      status: "unwritable",
      path,
      pendingCount: migrations.length,
      appliedCount: 0,
      writable: false,
      message: `Parent directory for "${path}" is not writable.`,
    };
  }
  return {
    status: "missing",
    path,
    pendingCount: migrations.length,
    appliedCount: 0,
    writable: dirWritable,
  };
}

function inspectExistingFile(
  path: string,
  stat: Stats,
  mode: Exclude<DatabaseAccessMode, "none">,
  migrations: readonly EmbeddedMigration[],
): DatabaseInspectionResult {
  if (!stat.isFile()) {
    return {
      status: "path_error",
      path,
      pendingCount: 0,
      appliedCount: 0,
      writable: false,
      message: `Database path "${path}" is not a regular file.`,
    };
  }

  const fileWritable = isWritablePath(path) && isWritablePath(dirname(path));

  if (mode === "read-write" && !fileWritable) {
    return {
      status: "unwritable",
      path,
      pendingCount: 0,
      appliedCount: 0,
      writable: false,
      message: `Database file "${path}" or its directory is not writable.`,
    };
  }

  if (stat.size === 0) {
    return {
      status: "empty",
      path,
      pendingCount: migrations.length,
      appliedCount: 0,
      writable: fileWritable,
    };
  }

  return inspectSqliteContents(path, fileWritable, migrations);
}

function inspectSqliteContents(
  path: string,
  fileWritable: boolean,
  migrations: readonly EmbeddedMigration[],
): DatabaseInspectionResult {
  let sqlite: Database | undefined;
  try {
    sqlite = new Database(path, { readonly: true });
    sqlite.run("PRAGMA busy_timeout = 50;");
    const quickCheck = sqlite
      .query<{ quick_check: string }, []>("PRAGMA quick_check(1);")
      .get();
    if (!quickCheck || quickCheck.quick_check !== "ok") {
      return {
        status: "corrupt",
        path,
        pendingCount: 0,
        appliedCount: 0,
        writable: fileWritable,
        message: `Database "${path}" failed SQLite integrity check.`,
      };
    }

    if (!hasUserTables(sqlite)) {
      return {
        status: "empty",
        path,
        pendingCount: migrations.length,
        appliedCount: 0,
        writable: fileWritable,
      };
    }

    if (!hasMigrationsTable(sqlite)) {
      return {
        status: "foreign",
        path,
        pendingCount: 0,
        appliedCount: 0,
        writable: fileWritable,
        message: `Database "${path}" contains unrelated tables and is not a DevTools database.`,
      };
    }

    const rows = sqlite
      .query<{ hash: string }, []>(
        'SELECT hash FROM "__devtools_migrations" ORDER BY id ASC',
      )
      .all();
    return classifyAppliedHashes(
      rows.map((r) => r.hash),
      migrations,
      path,
      fileWritable,
    );
  } catch (err) {
    return classifySqliteOpenError(err, path, fileWritable);
  } finally {
    sqlite?.close(true);
  }
}

/**
 * Throws {@link DatabaseCompatibilityError} if an inspection result represents
 * an incompatible, corrupt, locked, or unwritable database.
 */
export function assertInspectionCompatible(
  inspection: DatabaseInspectionResult,
): void {
  if (
    inspection.status === "newer" ||
    inspection.status === "foreign" ||
    inspection.status === "diverged" ||
    inspection.status === "corrupt" ||
    inspection.status === "path_error" ||
    inspection.status === "locked" ||
    inspection.status === "unwritable"
  ) {
    throw new DatabaseCompatibilityError(
      inspection.status,
      inspection.path,
      inspection.message ??
        `Database at "${inspection.path}" cannot be opened (${inspection.status}).`,
    );
  }
}

function isBrokenSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Inspects a SQLite database path without creating new database files (for missing or empty paths)
 * or mutating database contents.
 *
 * @remarks
 * Opening an existing non-empty SQLite file with `{ readonly: true }` may still cause SQLite to
 * materialize `-wal`/`-shm` sidecar files in writable directories when inspecting WAL-mode databases.
 *
 * @param options - Target path, access mode (`"read"` | `"read-write"`), and optional migrations list.
 * @returns Classified {@link DatabaseInspectionResult}.
 */
export function inspectDatabase(
  options: InspectDatabaseOptions,
): DatabaseInspectionResult {
  const { path, mode = "read", migrations = EMBEDDED_MIGRATIONS } = options;

  if (path === ":memory:") {
    return {
      status: "missing",
      path,
      pendingCount: migrations.length,
      appliedCount: 0,
      writable: true,
    };
  }

  let stat: Stats;
  try {
    stat = statSync(path);
  } catch (err) {
    const code = getErrorCode(err);
    if (code === "ENOENT") {
      if (isBrokenSymlink(path)) {
        return {
          status: "path_error",
          path,
          pendingCount: 0,
          appliedCount: 0,
          writable: false,
          message: `Database path "${path}" is a broken symbolic link.`,
        };
      }
      return inspectMissingPath(path, mode, migrations);
    }
    if (code === "EACCES" || code === "EPERM") {
      return {
        status: "unwritable",
        path,
        pendingCount: 0,
        appliedCount: 0,
        writable: false,
        message: `Database path "${path}" is not accessible (${code}).`,
      };
    }
    return {
      status: "path_error",
      path,
      pendingCount: 0,
      appliedCount: 0,
      writable: false,
      message: `Database path "${path}" cannot be accessed (${code || "stat error"}).`,
    };
  }

  const resolvedPath = canonicalizeExistingPath(path);
  return inspectExistingFile(resolvedPath, stat, mode, migrations);
}
