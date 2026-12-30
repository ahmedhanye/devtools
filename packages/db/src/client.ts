import type { EnvMap } from "@devtools/core";
import { formatSpanName } from "@devtools/core/node";
import { BunFileSystem, BunPath } from "@effect/platform-bun";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import { Digest } from "effect/crypto";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import {
  assertNonNegativeInt,
  openPhysicalConnection,
  readDisconnected,
  type DevtoolsDb,
  type PhysicalConnection,
  type SyncOnly,
} from "./client-connection";
import {
  canonicalizeExistingPath,
  resolveDatabaseTargetPathEffect,
  resolveInitialDatabasePath,
} from "./config";
import { DatabaseClosedError, type DatabaseCompatibilityError } from "./errors";
import type { DatabaseInspectionResult } from "./inspector";

export type { DevtoolsDb, SyncOnly };

const DEFAULT_BUSY_TIMEOUT_MS = 5000;
const DEFAULT_IDLE_TIMEOUT_MS = 30_000;

/**
 * Default Bun platform services layer supplying `FileSystem`, `Path`, and `Digest` for `@devtools/db`.
 */
export const BunDbPlatformLayer: Layer.Layer<
  FileSystem.FileSystem | Path.Path | Digest.Digest
> = Layer.mergeAll(BunFileSystem.layer, BunPath.layer, Digest.layerWebCrypto);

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
  path?: string;
  memory?: boolean;
  autoInit?: boolean;
  env?: EnvMap;
  cwd?: () => string;
  isStandalone?: boolean;
  busyTimeoutMs?: number;
  idleTimeoutMs?: number;
  initialInspection?: DatabaseInspectionResult;
}

const resolveCanonicalTargetPath = (options: DatabaseOptions) =>
  resolveDatabaseTargetPathEffect({
    customPath: options.path,
    memory: options.memory,
    env: options.env,
    cwd: options.cwd,
    isStandalone: options.isStandalone,
  }).pipe(Effect.flatMap(canonicalizeExistingPath));

const makeDatabase = Effect.fn(formatSpanName("db", "makeDatabase"))(function* (
  options: DatabaseOptions = {},
) {
  const scope = yield* Effect.scope;
  const clock = yield* Clock.Clock;
  const platformContext = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | Digest.Digest
  >();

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
          if (conn?.writeDepth === 0) {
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
    const current = override ?? pendingInitialInspection;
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
          const opened = yield* openPhysicalConnection(
            targetPath,
            isMemory,
            autoInit,
            busyTimeoutMs,
            consumeInitialInspection(verifiedInspection),
          ).pipe(
            Effect.provide(platformContext),
            Effect.provideService(Clock.Clock, clock),
          );
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- closed can flip concurrently in finalizer while openPhysicalConnection yields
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
        return yield* readDisconnected(
          targetPath,
          autoInit,
          busyTimeoutMs,
          initial,
          fn,
          (inspection) => runConnected(fn, inspection),
        ).pipe(
          Effect.provide(platformContext),
          Effect.provideService(Clock.Clock, clock),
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
    ensureReady: Effect.gen(function* () {
      yield* ensureConnection();
      yield* scheduleIdleFiber;
    }),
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
  static readonly layer = (
    options: DatabaseOptions = {},
  ): Layer.Layer<
    Database,
    Effect.Error<ReturnType<typeof makeDatabase>>,
    FileSystem.FileSystem | Path.Path | Digest.Digest
  > => Layer.effect(Database, makeDatabase(options));

  static readonly live = (
    options: DatabaseOptions = {},
  ): Layer.Layer<Database> =>
    Database.layer(options).pipe(Layer.provide(BunDbPlatformLayer));
}

export interface ManagedDatabase {
  readonly db: DatabaseService;
  readonly dispose: () => Promise<void>;
}

export function createManagedDatabase(
  options: DatabaseOptions = {},
): ManagedDatabase {
  let resolvedPath = resolveInitialDatabasePath({
    customPath: options.path,
    memory: options.memory,
    env: options.env,
    cwd: options.cwd,
    isStandalone: options.isStandalone,
  });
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
      : Effect.promise(() =>
          runtime.runPromise(
            Effect.flatMap(Database, (service) => {
              cachedService = service;
              resolvedPath = service.path;
              return service.resolvePath;
            }),
          ),
        ),
  );

  return {
    db: {
      get path() {
        return resolvedPath;
      },
      resolvePath,
      ensureReady: runInRuntime((service) => service.ensureReady),
      read: <T>(fn: (devtoolsDb: DevtoolsDb) => SyncOnly<T>) =>
        runInRuntime((service) => service.read(fn)),
      write: <T>(fn: (tx: DevtoolsDb) => SyncOnly<T>) =>
        runInRuntime((service) => service.write(fn)),
    },
    dispose: async () => {
      if (disposed) return;
      disposed = true;
      cachedService = null;
      await runtime.dispose();
    },
  };
}
