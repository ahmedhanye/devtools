import { Database as BunSqliteDatabase } from "bun:sqlite";

import { drizzle } from "drizzle-orm/bun-sqlite";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import * as Effect from "effect/Effect";

import { canonicalizeExistingPath, ensureParentDirectory } from "./config";
import { listLiveDaemons, resolveDaemonPidPath } from "./daemon-pid";
import {
  type DatabaseClosedError,
  DatabaseCompatibilityError,
  DatabaseCorruptReason,
  DatabaseDaemonActiveReason,
  DatabasePathErrorReason,
  DatabaseUnwritableReason,
} from "./errors";
import {
  getPlatformErrorReason,
  inspectDatabase,
  inspectionToCompatibilityError,
  makeOutdatedDatabaseError,
  type DatabaseInspectionResult,
} from "./inspector";
import { initializeBaselineSchema } from "./migrator";
import { schema } from "./schema/schema";

export type DevtoolsDb = BaseSQLiteDatabase<"sync", void, typeof schema>;

export type SyncOnly<T> = T extends {
  readonly then: (...args: never[]) => unknown;
}
  ? never
  : T extends PromiseLike<unknown>
    ? never
    : T;

export interface PhysicalConnection {
  sqlite: BunSqliteDatabase;
  db: DevtoolsDb;
  activeTx: DevtoolsDb | null;
  writeDepth: number;
}

let cachedBaselineBytes: Uint8Array | null = null;

export function assertNonNegativeInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
  return value;
}

function configureSqlitePragmas(
  sqlite: BunSqliteDatabase,
  isMemory: boolean,
  busyTimeoutMs: number,
): void {
  sqlite.run(`PRAGMA busy_timeout = ${busyTimeoutMs};`);
  sqlite.run("PRAGMA foreign_keys = ON;");
  if (!isMemory) {
    sqlite.run("PRAGMA journal_mode = WAL;");
    sqlite.run("PRAGMA synchronous = NORMAL;");
  }
}

const getBaselineSchemaBytes = Effect.fnUntraced(function* () {
  if (cachedBaselineBytes !== null) {
    return cachedBaselineBytes;
  }
  const seed = new BunSqliteDatabase(":memory:");
  try {
    seed.run("PRAGMA foreign_keys = ON;");
    yield* initializeBaselineSchema(seed).pipe(Effect.orDie);
    cachedBaselineBytes = seed.serialize();
    return cachedBaselineBytes;
  } finally {
    seed.close(true);
  }
});

function readWithReadOnlyConnection<T>(
  targetPath: string,
  busyTimeoutMs: number,
  fn: (db: DevtoolsDb) => SyncOnly<T>,
): T {
  const roSqlite = new BunSqliteDatabase(targetPath, { readonly: true });
  try {
    roSqlite.run(`PRAGMA busy_timeout = ${busyTimeoutMs};`);
    return fn(drizzle(roSqlite, { schema }));
  } finally {
    roSqlite.close(true);
  }
}

const readEmptyInMemory = Effect.fnUntraced(function* <T>(
  fn: (db: DevtoolsDb) => SyncOnly<T>,
  autoInit: boolean,
) {
  if (!autoInit) {
    const ephemeral = new BunSqliteDatabase(":memory:");
    try {
      ephemeral.run("PRAGMA foreign_keys = ON;");
      return fn(drizzle(ephemeral, { schema }));
    } finally {
      ephemeral.close(true);
    }
  }
  const bytes = yield* getBaselineSchemaBytes();
  const ro = BunSqliteDatabase.deserialize(bytes, {
    readonly: true,
    strict: true,
  });
  try {
    return fn(drizzle(ro, { schema }));
  } finally {
    ro.close(true);
  }
});

export const readDisconnected = Effect.fnUntraced(function* <T>(
  targetPath: string,
  autoInit: boolean,
  busyTimeoutMs: number,
  initialInspection: DatabaseInspectionResult | undefined,
  fn: (db: DevtoolsDb) => SyncOnly<T>,
  fallback: (
    inspection: DatabaseInspectionResult,
  ) => Effect.Effect<T, DatabaseCompatibilityError | DatabaseClosedError>,
) {
  const inspection =
    initialInspection ??
    (yield* inspectDatabase({ path: targetPath, mode: "read" }));
  if (inspection.status === "missing" || inspection.status === "empty") {
    return yield* readEmptyInMemory(fn, autoInit);
  }
  const compatErr = inspectionToCompatibilityError(inspection);
  if (compatErr !== null) {
    return yield* Effect.fail(compatErr);
  }
  if (inspection.status === "outdated") {
    return yield* Effect.fail(makeOutdatedDatabaseError(inspection));
  }
  if (inspection.status === "current" && !inspection.writable) {
    return yield* Effect.sync(() =>
      readWithReadOnlyConnection(inspection.path, busyTimeoutMs, fn),
    );
  }
  return yield* fallback(inspection);
});

const checkPeerDaemonBeforeUpgrade = Effect.fnUntraced(function* (
  resolvedPath: string,
) {
  const pidPath = yield* resolveDaemonPidPath({ dbPath: resolvedPath });
  const daemons = yield* listLiveDaemons(pidPath);
  const peer = daemons.find((daemon) => daemon.pid !== process.pid);
  if (peer) {
    return yield* Effect.fail(
      new DatabaseCompatibilityError({
        reason: new DatabaseDaemonActiveReason({
          dbPath: resolvedPath,
          daemonPid: peer.pid,
          description: `Cannot upgrade database while devtools web (PID ${peer.pid}) is running.`,
        }),
      }),
    );
  }
  return undefined;
});

function mapBackupPlatformError(
  resolvedPath: string,
  err: unknown,
): DatabaseCompatibilityError {
  const { tag } = getPlatformErrorReason(err);
  const description = `Cannot create pre-upgrade backup for "${resolvedPath}": ${
    err instanceof Error ? err.message : String(err)
  }`;
  return new DatabaseCompatibilityError({
    reason:
      tag === "PermissionDenied"
        ? new DatabaseUnwritableReason({ dbPath: resolvedPath, description })
        : new DatabasePathErrorReason({ dbPath: resolvedPath, description }),
  });
}

export const openPhysicalConnection = Effect.fnUntraced(function* (
  targetPath: string,
  isMemory: boolean,
  autoInit: boolean,
  busyTimeoutMs: number,
  verifiedInspection?: DatabaseInspectionResult,
) {
  const resolvedPath = isMemory
    ? targetPath
    : yield* canonicalizeExistingPath(targetPath);
  if (!isMemory) {
    const inspection =
      verifiedInspection?.path === resolvedPath && verifiedInspection.writable
        ? verifiedInspection
        : yield* inspectDatabase({ path: resolvedPath, mode: "read-write" });
    const compatErr = inspectionToCompatibilityError(inspection);
    if (compatErr !== null) {
      return yield* Effect.fail(compatErr);
    }
    yield* ensureParentDirectory(resolvedPath);
  }

  const sqlite = new BunSqliteDatabase(resolvedPath, { create: true });
  return yield* Effect.gen(function* () {
    configureSqlitePragmas(sqlite, isMemory, busyTimeoutMs);
    if (autoInit) {
      yield* initializeBaselineSchema(sqlite, undefined, {
        dbPath: resolvedPath,
        ...(isMemory
          ? {}
          : { beforeUpgrade: checkPeerDaemonBeforeUpgrade(resolvedPath) }),
      }).pipe(
        Effect.catchTag("PlatformError", (err) =>
          Effect.fail(mapBackupPlatformError(resolvedPath, err)),
        ),
        Effect.catchTag("DatabaseMigrationError", (err) =>
          Effect.fail(
            new DatabaseCompatibilityError({
              reason: new DatabaseCorruptReason({
                dbPath: resolvedPath,
                description: err.message,
              }),
            }),
          ),
        ),
      );
    }
    const db = drizzle(sqlite, { schema });
    return {
      sqlite,
      db,
      activeTx: null,
      writeDepth: 0,
    } satisfies PhysicalConnection;
  }).pipe(
    Effect.tapCause(() =>
      Effect.sync(() => {
        sqlite.close(true);
      }),
    ),
  );
});
