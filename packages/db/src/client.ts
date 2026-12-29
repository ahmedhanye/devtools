import { Database as BunSqliteDatabase } from "bun:sqlite";
import { BunFileSystem, BunPath } from "@effect/platform-bun";
import type { EnvMap } from "@devtools/core";
import { drizzle } from "drizzle-orm/bun-sqlite";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import {
  canonicalizeExistingPath,
  ensureParentDirectory,
  resolveDatabaseTargetPathEffect,
  resolveInitialDatabasePath,
} from "./config";
import { listLiveDaemons, resolveDaemonPidPath } from "./daemon-pid";
import {
  DatabaseClosedError,
  DatabaseCompatibilityError,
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

const DEFAULT_BUSY_TIMEOUT_MS = 5000;
const DEFAULT_IDLE_TIMEOUT_MS = 30_000;

/**
 * Default Bun platform services layer supplying `FileSystem` and `Path` for `@devtools/db`.
 */
export const BunDbPlatformLayer: Layer.Layer<
  FileSystem.FileSystem | Path.Path
> = Layer.mergeAll(BunFileSystem.layer, BunPath.layer);

/**
 * Drizzle ORM database instance bound to the devtools schema.
 *
 * @remarks
 * Uses the shared `BaseSQLiteDatabase` base class so both `drizzle()` connections
 * and `SQLiteTransaction` callbacks satisfy the contract without unsafe casts.
 */
export type DevtoolsDb = BaseSQLiteDatabase<"sync", void, typeof schema>;

/**
 * Rejects `Promise`, `PromiseLike`, and arbitrary `{ then(...) }` thenables at compile time
 * so synchronous `bun:sqlite` callbacks never accidentally `await` outside the transaction.
 */
export type SyncOnly<T> = T extends {
  readonly then: (...args: never[]) => unknown;
}
  ? never
  : T extends PromiseLike<unknown>
    ? never
    : T;

/**
 * Scoped Effect interface exposed by the {@link Database} service.
 */
export interface DatabaseService {
  readonly path: string;
  readonly resolvePath: Effect.Effect<string>;
  readonly ensureReady: Effect.Effect<
    void,
    DatabaseCompatibilityError | DatabaseClosedError
  >;
  readonly read: <T>(
    fn: (db: DevtoolsDb) => SyncOnly<T>,
  ) => Effect.Effect<T, DatabaseCompatibilityError | DatabaseClosedError>;
  readonly write: <T>(
    fn: (tx: DevtoolsDb) => SyncOnly<T>,
  ) => Effect.Effect<T, DatabaseCompatibilityError | DatabaseClosedError>;
}

/**
 * Configuration options for {@link Database.layer} and {@link Database.live}.
 */
export interface DatabaseOptions {
  /** Explicit SQLite file path (or `":memory:"`). Overrides env and defaults. */
  path?: string;
  /** Open an isolated in-memory database instead of a file on disk. */
  memory?: boolean;
  /** Apply embedded schema migrations automatically on first physical open. */
  autoInit?: boolean;
  /** Optional environment map used for database path resolution. */
  env?: EnvMap;
  /** Optional working-directory provider for relative paths. */
  cwd?: () => string;
  /** Mark invocation as standalone CLI/API mode when resolving database path. */
  isStandalone?: boolean;
  /** SQLite `PRAGMA busy_timeout` in milliseconds (default `5000`). */
  busyTimeoutMs?: number;
  /**
   * Idle timeout in milliseconds before closing file-backed SQLite connections
   * automatically (default `30000`; `0` disables idle-close; always `0` for `:memory:`).
   */
  idleTimeoutMs?: number;
  /**
   * Optional pre-verified inspection result from a single-pass CLI preflight check
   * to avoid re-inspecting the database on the first physical open.
   */
  initialInspection?: DatabaseInspectionResult;
}

interface PhysicalConnection {
  sqlite: BunSqliteDatabase;
  db: DevtoolsDb;
  activeTx: DevtoolsDb | null;
  writeDepth: number;
}

let cachedBaselineBytes: Uint8Array | null = null;

function assertNonNegativeInt(value: number, name: string): number {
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

const readDisconnected = Effect.fnUntraced(function* <T>(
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
    yield* Effect.fail(
      new DatabaseCompatibilityError({
        reason: new DatabaseDaemonActiveReason({
          dbPath: resolvedPath,
          daemonPid: peer.pid,
          description: `Cannot upgrade database while devtools web (PID ${peer.pid}) is running.`,
        }),
      }),
    );
  }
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

const openPhysicalConnection = Effect.fnUntraced(function* (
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
      verifiedInspection &&
      verifiedInspection.path === resolvedPath &&
      verifiedInspection.writable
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

const resolveCanonicalTargetPath = (options: DatabaseOptions) =>
  resolveDatabaseTargetPathEffect({
    customPath: options.path,
    memory: options.memory,
    env: options.env,
    cwd: options.cwd,
    isStandalone: options.isStandalone,
  }).pipe(Effect.flatMap(canonicalizeExistingPath));

const makeDatabase = Effect.fn("db.makeDatabase")(function* (
  options: DatabaseOptions = {},
) {
  const scope = yield* Effect.scope;
  const clock = yield* Clock.Clock;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;

  const providePlatform = <A, E, R>(
    eff: Effect.Effect<A, E, R>,
  ): Effect.Effect<
    A,
    E,
    Exclude<Exclude<R, FileSystem.FileSystem>, Path.Path>
  > =>
    eff.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
      // Clock.Clock is a Context.Reference in Effect v4, so provideService leaves R unchanged.
      Effect.provideService(Clock.Clock, clock),
    );

  const targetPath = yield* resolveCanonicalTargetPath(options);
  const isMemory = targetPath === ":memory:";
  const autoInit = options.autoInit ?? true;
  const busyTimeoutMs = assertNonNegativeInt(
    options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS,
    "busyTimeoutMs",
  );
  const requestedIdleMs = assertNonNegativeInt(
    options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
    "idleTimeoutMs",
  );
  const idleTimeoutMs = isMemory ? 0 : requestedIdleMs;

  const connLock = yield* Semaphore.make(1);
  let conn: PhysicalConnection | null = null;
  let idleFiber: Fiber.Fiber<void> | null = null;
  let closed = false;
  let savepointSeq = 0;
  let pendingInitialInspection = options.initialInspection;

  const cancelIdleFiber = Effect.gen(function* () {
    if (idleFiber !== null) {
      const activeFiber = idleFiber;
      idleFiber = null;
      yield* Fiber.interrupt(activeFiber);
    }
  });

  function closePhysicalConnectionSync(active: PhysicalConnection): void {
    conn = null;
    if (!isMemory) {
      try {
        // Zero busy_timeout first so PRAGMA optimize skips rather than stalls under external writers.
        active.sqlite.run("PRAGMA busy_timeout = 0;");
        active.sqlite.run("PRAGMA optimize;");
      } catch {
        // Ignore optimize failures on teardown or transient lock contention.
      }
    }
    // Drizzle creates uncached statements; force close(true) so -wal/-shm sidecars are cleaned up immediately.
    active.sqlite.close(true);
  }

  const scheduleIdleFiber = Effect.gen(function* () {
    yield* cancelIdleFiber;
    if (closed || idleTimeoutMs <= 0 || conn === null || conn.writeDepth > 0) {
      return;
    }
    const fiber = yield* Effect.sleep(Duration.millis(idleTimeoutMs)).pipe(
      Effect.provideService(Clock.Clock, clock),
      Effect.andThen(
        Effect.sync(() => {
          idleFiber = null;
          if (conn !== null && conn.writeDepth === 0) {
            closePhysicalConnectionSync(conn);
          }
        }),
      ),
      Effect.forkIn(scope),
    );
    idleFiber = fiber;
  });

  const consumeInitialInspection = (
    override?: DatabaseInspectionResult,
  ): DatabaseInspectionResult | undefined => {
    if (override !== undefined) {
      pendingInitialInspection = undefined;
      return override;
    }
    const current = pendingInitialInspection;
    pendingInitialInspection = undefined;
    return current;
  };

  const ensureConnection = (
    verifiedInspection?: DatabaseInspectionResult,
  ): Effect.Effect<
    PhysicalConnection,
    DatabaseCompatibilityError | DatabaseClosedError
  > =>
    connLock.withPermit(
      Effect.gen(function* () {
        if (closed) {
          return yield* Effect.fail(
            new DatabaseClosedError({ dbPath: targetPath }),
          );
        }
        yield* cancelIdleFiber;
        if (conn === null) {
          const inspection = consumeInitialInspection(verifiedInspection);
          const opened = yield* providePlatform(
            openPhysicalConnection(
              targetPath,
              isMemory,
              autoInit,
              busyTimeoutMs,
              inspection,
            ),
          );
          if (closed) {
            closePhysicalConnectionSync(opened);
            return yield* Effect.fail(
              new DatabaseClosedError({ dbPath: targetPath }),
            );
          }
          conn = opened;
        }
        return conn;
      }),
    );

  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      // Mark closed before waiting on connLock so an in-flight open sees closure immediately.
      closed = true;
      return connLock.withPermit(
        Effect.gen(function* () {
          yield* cancelIdleFiber;
          if (conn !== null) {
            closePhysicalConnectionSync(conn);
          }
        }),
      );
    }),
  );

  const ensureReady: DatabaseService["ensureReady"] = Effect.gen(function* () {
    yield* ensureConnection();
    yield* scheduleIdleFiber;
  });

  const runConnected = <T>(
    fn: (db: DevtoolsDb) => SyncOnly<T>,
    verifiedInspection?: DatabaseInspectionResult,
  ) =>
    Effect.ensuring(
      Effect.gen(function* () {
        const active = yield* ensureConnection(verifiedInspection);
        return yield* Effect.sync(() => fn(active.activeTx ?? active.db));
      }),
      scheduleIdleFiber,
    );

  const read: DatabaseService["read"] = <T>(
    fn: (db: DevtoolsDb) => SyncOnly<T>,
  ) =>
    Effect.gen(function* () {
      if (closed) {
        return yield* Effect.fail(
          new DatabaseClosedError({ dbPath: targetPath }),
        );
      }
      if (conn === null && !isMemory) {
        const initial = consumeInitialInspection();
        return yield* providePlatform(
          readDisconnected(
            targetPath,
            autoInit,
            busyTimeoutMs,
            initial,
            fn,
            (inspection) => runConnected(fn, inspection),
          ),
        );
      }
      return yield* runConnected(fn);
    });

  const write: DatabaseService["write"] = <T>(
    fn: (tx: DevtoolsDb) => SyncOnly<T>,
  ) =>
    Effect.ensuring(
      Effect.gen(function* () {
        const active = yield* ensureConnection();
        if (active.activeTx !== null) {
          const activeTx = active.activeTx;
          const spName = `devtools_sp_${++savepointSeq}`;
          return yield* Effect.sync(() => {
            active.sqlite.run(`SAVEPOINT ${spName};`);
            active.writeDepth += 1;
            try {
              const result = fn(activeTx);
              active.sqlite.run(`RELEASE SAVEPOINT ${spName};`);
              return result;
            } catch (error) {
              try {
                active.sqlite.run(
                  `ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};`,
                );
              } catch {
                // Preserve the original failure when the enclosing transaction/savepoint was already invalidated.
              }
              throw error;
            } finally {
              active.writeDepth -= 1;
            }
          });
        }

        return yield* Effect.sync(() =>
          active.db.transaction(
            (tx) => {
              active.activeTx = tx;
              active.writeDepth = 1;
              try {
                return fn(tx);
              } finally {
                active.activeTx = null;
                active.writeDepth = 0;
              }
            },
            { behavior: "immediate" },
          ),
        );
      }),
      scheduleIdleFiber,
    );

  return Database.of({
    path: targetPath,
    resolvePath: Effect.succeed(targetPath),
    ensureReady,
    read,
    write,
  });
});

/**
 * Scoped Effect service managing lazy embedded SQLite lifecycle, WAL configuration,
 * idle-close fibers, zero-file disconnected reads, and synchronous Drizzle transactions.
 */
export class Database extends Context.Service<Database, DatabaseService>()(
  "@devtools/db/Database",
) {
  /**
   * Builds a scoped `Database` layer requiring `FileSystem`, `Path`, and `Clock`.
   */
  static readonly layer = (options: DatabaseOptions = {}) =>
    Layer.effect(Database, makeDatabase(options));

  /**
   * Builds a self-contained scoped `Database` layer backed by Bun platform services.
   */
  static readonly live = (options: DatabaseOptions = {}) =>
    Database.layer(options).pipe(Layer.provide(BunDbPlatformLayer));
}

/**
 * Lazily backed {@link DatabaseService} owned by a single `ManagedRuntime` scope.
 *
 * @remarks
 * Intended for imperative composition roots (`apps/api`, `apps/cli`) that construct
 * dependencies synchronously while still executing all SQLite work inside a single
 * scoped Effect `Database` service disposed asynchronously on shutdown.
 */
export interface ManagedDatabase {
  readonly db: DatabaseService;
  readonly dispose: () => Promise<void>;
}

/**
 * Creates a lazy `ManagedRuntime`-backed {@link DatabaseService} and matching `dispose()` hook.
 *
 * @param options - Optional database path, pragma, idle-close, and preflight inspection options.
 * @returns Owned `{ db, dispose }` handle pair.
 */
export function createManagedDatabase(
  options: DatabaseOptions = {},
): ManagedDatabase {
  const path = resolveInitialDatabasePath({
    customPath: options.path,
    memory: options.memory,
    env: options.env,
    cwd: options.cwd,
    isStandalone: options.isStandalone,
  });
  let resolvedPath = path;
  const runtime = ManagedRuntime.make(Database.live(options));
  let disposed = false;
  let cachedService: DatabaseService | null = null;
  let syncDepth = 0;

  const runInRuntime = <T>(
    build: (
      service: DatabaseService,
    ) => Effect.Effect<T, DatabaseCompatibilityError | DatabaseClosedError>,
  ): Effect.Effect<T, DatabaseCompatibilityError | DatabaseClosedError> => {
    if (disposed) {
      return Effect.fail(new DatabaseClosedError({ dbPath: resolvedPath }));
    }
    if (syncDepth > 0 && cachedService !== null) {
      return build(cachedService);
    }
    return Effect.promise(() =>
      runtime.runPromiseExit(
        Effect.flatMap(Database, (service) => {
          cachedService = service;
          resolvedPath = service.path;
          syncDepth += 1;
          return Effect.ensuring(
            build(service),
            Effect.sync(() => {
              syncDepth -= 1;
            }),
          );
        }),
      ),
    ).pipe(
      Effect.flatMap((exit) => {
        if (disposed && exit._tag === "Failure") {
          return Effect.fail(new DatabaseClosedError({ dbPath: resolvedPath }));
        }
        return exit;
      }),
    );
  };

  const resolvePath: Effect.Effect<string> = Effect.suspend(() =>
    cachedService !== null
      ? Effect.succeed(cachedService.path)
      : resolveCanonicalTargetPath(options).pipe(
          Effect.tap((target) =>
            Effect.sync(() => {
              resolvedPath = target;
            }),
          ),
          Effect.provide(BunDbPlatformLayer),
        ),
  );

  const db: DatabaseService = {
    get path() {
      return resolvedPath;
    },
    resolvePath,
    ensureReady: runInRuntime((service) => service.ensureReady),
    read: <T>(fn: (devtoolsDb: DevtoolsDb) => SyncOnly<T>) =>
      runInRuntime((service) => service.read(fn)),
    write: <T>(fn: (tx: DevtoolsDb) => SyncOnly<T>) =>
      runInRuntime((service) => service.write(fn)),
  };

  return {
    db,
    dispose: async () => {
      if (disposed) {
        return;
      }
      disposed = true;
      cachedService = null;
      await runtime.dispose();
    },
  };
}
