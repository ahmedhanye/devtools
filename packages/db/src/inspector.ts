import { Database as BunSqliteDatabase } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { canonicalizeExistingPath, fsExistsSafe } from "./config";
import {
  DatabaseCompatibilityError,
  DatabaseCorruptReason,
  DatabaseDivergedReason,
  DatabaseForeignReason,
  DatabaseLockedReason,
  DatabaseNewerReason,
  DatabaseOutdatedReason,
  DatabasePathErrorReason,
  DatabaseUnwritableReason,
} from "./errors";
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

export function getPlatformErrorReason(err: unknown): {
  tag: string;
  causeCode: string;
} {
  if (typeof err === "object" && err !== null) {
    const tagValue: unknown = Reflect.get(err, "_tag");
    if (tagValue === "PlatformError") {
      const reason: unknown = Reflect.get(err, "reason");
      if (typeof reason === "object" && reason !== null) {
        const reasonTag: unknown = Reflect.get(reason, "_tag");
        return {
          tag: typeof reasonTag === "string" ? reasonTag : "",
          causeCode: getErrorCode(Reflect.get(reason, "cause")),
        };
      }
    }
  }
  return { tag: "", causeCode: getErrorCode(err) };
}

const isWritablePath = Effect.fnUntraced(function* (targetPath: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.access(targetPath, { writable: true }).pipe(
    Effect.as(true),
    Effect.catch(() => Effect.succeed(false)),
  );
});

const findNearestExistingAncestor = Effect.fnUntraced(function* (
  targetPath: string,
) {
  const path = yield* Path.Path;
  let current = path.dirname(targetPath);
  while (current !== path.dirname(current)) {
    if (yield* fsExistsSafe(current)) {
      break;
    }
    current = path.dirname(current);
  }
  return current;
});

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

const inspectMissingPath = Effect.fnUntraced(function* (
  path: string,
  mode: Exclude<DatabaseAccessMode, "none">,
  migrations: readonly EmbeddedMigration[],
) {
  const ancestor = yield* findNearestExistingAncestor(path);
  const dirWritable = ancestor ? yield* isWritablePath(ancestor) : false;
  if (mode === "read-write" && !dirWritable) {
    return {
      status: "unwritable",
      path,
      pendingCount: migrations.length,
      appliedCount: 0,
      writable: false,
      message: `Parent directory for "${path}" is not writable.`,
    } satisfies DatabaseInspectionResult;
  }
  return {
    status: "missing",
    path,
    pendingCount: migrations.length,
    appliedCount: 0,
    writable: dirWritable,
  } satisfies DatabaseInspectionResult;
});

const inspectExistingFile = Effect.fnUntraced(function* (
  filePath: string,
  info: FileSystem.File.Info,
  mode: Exclude<DatabaseAccessMode, "none">,
  migrations: readonly EmbeddedMigration[],
) {
  if (info.type !== "File") {
    return {
      status: "path_error",
      path: filePath,
      pendingCount: 0,
      appliedCount: 0,
      writable: false,
      message: `Database path "${filePath}" is not a regular file.`,
    } satisfies DatabaseInspectionResult;
  }

  const pathService = yield* Path.Path;
  const fileWritable =
    (yield* isWritablePath(filePath)) &&
    (yield* isWritablePath(pathService.dirname(filePath)));

  if (mode === "read-write" && !fileWritable) {
    return {
      status: "unwritable",
      path: filePath,
      pendingCount: 0,
      appliedCount: 0,
      writable: false,
      message: `Database file "${filePath}" or its directory is not writable.`,
    } satisfies DatabaseInspectionResult;
  }

  if (Number(info.size) === 0) {
    return {
      status: "empty",
      path: filePath,
      pendingCount: migrations.length,
      appliedCount: 0,
      writable: fileWritable,
    } satisfies DatabaseInspectionResult;
  }

  return inspectSqliteContents(filePath, fileWritable, migrations);
});

function inspectSqliteContents(
  path: string,
  fileWritable: boolean,
  migrations: readonly EmbeddedMigration[],
): DatabaseInspectionResult {
  let sqlite: BunSqliteDatabase | undefined;
  try {
    sqlite = new BunSqliteDatabase(path, { readonly: true });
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

type IncompatibleStatus = Exclude<
  DatabaseInspectionStatus,
  "missing" | "empty" | "current" | "outdated"
>;

const buildAppliedCountReason = (
  Ctor: typeof DatabaseNewerReason | typeof DatabaseDivergedReason,
  inspection: DatabaseInspectionResult,
  description: string,
) =>
  new Ctor({
    dbPath: inspection.path,
    appliedCount: inspection.appliedCount,
    description,
  });

const buildSimpleReason = (
  Ctor:
    | typeof DatabaseForeignReason
    | typeof DatabaseCorruptReason
    | typeof DatabasePathErrorReason
    | typeof DatabaseLockedReason
    | typeof DatabaseUnwritableReason,
  inspection: DatabaseInspectionResult,
  description: string,
) => new Ctor({ dbPath: inspection.path, description });

const INSPECTION_ERROR_BUILDERS: Record<
  IncompatibleStatus,
  (
    inspection: DatabaseInspectionResult,
    description: string,
  ) => DatabaseCompatibilityError["reason"]
> = {
  newer: (i, d) => buildAppliedCountReason(DatabaseNewerReason, i, d),
  diverged: (i, d) => buildAppliedCountReason(DatabaseDivergedReason, i, d),
  foreign: (i, d) => buildSimpleReason(DatabaseForeignReason, i, d),
  corrupt: (i, d) => buildSimpleReason(DatabaseCorruptReason, i, d),
  path_error: (i, d) => buildSimpleReason(DatabasePathErrorReason, i, d),
  locked: (i, d) => buildSimpleReason(DatabaseLockedReason, i, d),
  unwritable: (i, d) => buildSimpleReason(DatabaseUnwritableReason, i, d),
};

/**
 * Converts an incompatible {@link DatabaseInspectionResult} into a typed
 * {@link DatabaseCompatibilityError}, or returns `null` when compatible.
 */
export function inspectionToCompatibilityError(
  inspection: DatabaseInspectionResult,
): DatabaseCompatibilityError | null {
  if (
    inspection.status === "missing" ||
    inspection.status === "empty" ||
    inspection.status === "current" ||
    inspection.status === "outdated"
  ) {
    return null;
  }
  const description =
    inspection.message ??
    `Database at "${inspection.path}" cannot be opened (${inspection.status}).`;
  return new DatabaseCompatibilityError({
    reason: INSPECTION_ERROR_BUILDERS[inspection.status](
      inspection,
      description,
    ),
  });
}

/**
 * Builds a typed `outdated` {@link DatabaseCompatibilityError} from an inspection result.
 */
export function makeOutdatedDatabaseError(
  inspection: DatabaseInspectionResult,
): DatabaseCompatibilityError {
  return new DatabaseCompatibilityError({
    reason: new DatabaseOutdatedReason({
      dbPath: inspection.path,
      pendingCount: inspection.pendingCount,
      appliedCount: inspection.appliedCount,
      description: `Database "${inspection.path}" schema is outdated (${inspection.pendingCount} pending migration${inspection.pendingCount === 1 ? "" : "s"}).`,
    }),
  });
}

/**
 * Throws {@link DatabaseCompatibilityError} if an inspection result represents
 * an incompatible, corrupt, locked, or unwritable database.
 */
export function assertInspectionCompatible(
  inspection: DatabaseInspectionResult,
): void {
  const err = inspectionToCompatibilityError(inspection);
  if (err !== null) {
    throw err;
  }
}

const isBrokenSymlink = Effect.fnUntraced(function* (targetPath: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.lstat(targetPath).pipe(
    Effect.map((info) => info.type === "SymbolicLink"),
    Effect.catch(() => Effect.succeed(false)),
  );
});

/**
 * Inspects a SQLite database path without creating new database files (for missing or empty paths)
 * or mutating database contents, using Effect `FileSystem` and `Path`.
 *
 * @remarks
 * Opening an existing non-empty SQLite file with `{ readonly: true }` may still cause SQLite to
 * materialize `-wal`/`-shm` sidecar files in writable directories when inspecting WAL-mode databases.
 */
export const inspectDatabase = Effect.fn("db.inspectDatabase")(function* (
  options: InspectDatabaseOptions,
) {
  const { path, mode = "read", migrations = EMBEDDED_MIGRATIONS } = options;

  if (path === ":memory:") {
    return {
      status: "missing",
      path,
      pendingCount: migrations.length,
      appliedCount: 0,
      writable: true,
    } satisfies DatabaseInspectionResult;
  }

  const fs = yield* FileSystem.FileSystem;
  const statResult = yield* Effect.result(fs.stat(path));
  if (statResult._tag === "Failure") {
    const { tag, causeCode } = getPlatformErrorReason(statResult.failure);
    if (tag === "NotFound" || causeCode === "ENOENT") {
      if (yield* isBrokenSymlink(path)) {
        return {
          status: "path_error",
          path,
          pendingCount: 0,
          appliedCount: 0,
          writable: false,
          message: `Database path "${path}" is a broken symbolic link.`,
        } satisfies DatabaseInspectionResult;
      }
      return yield* inspectMissingPath(path, mode, migrations);
    }
    if (
      tag === "PermissionDenied" ||
      causeCode === "EACCES" ||
      causeCode === "EPERM"
    ) {
      return {
        status: "unwritable",
        path,
        pendingCount: 0,
        appliedCount: 0,
        writable: false,
        message: `Database path "${path}" is not accessible (${causeCode || tag}).`,
      } satisfies DatabaseInspectionResult;
    }
    return {
      status: "path_error",
      path,
      pendingCount: 0,
      appliedCount: 0,
      writable: false,
      message: `Database path "${path}" cannot be accessed (${causeCode || tag || "stat error"}).`,
    } satisfies DatabaseInspectionResult;
  }

  const resolvedPath = yield* canonicalizeExistingPath(path);
  return yield* inspectExistingFile(
    resolvedPath,
    statResult.success,
    mode,
    migrations,
  );
});
