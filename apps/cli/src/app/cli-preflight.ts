import type { EnvMap } from "@devtools/core";
import {
  createObservabilityLayer,
  createObservabilityLayerFromEnv,
  resolveObservabilityConfig,
} from "@devtools/core/node";
import type {
  createManagedDatabase as CreateManagedDatabaseFn,
  DatabaseAccessMode,
  DatabaseInspectionResult,
  DatabaseService,
  ManagedDatabase,
} from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import type { BunServices as BunServicesType } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import type { DaemonInstance } from "../daemon";
import { formatStderrError } from "./cli-output";

export interface LazyLighthouseStore {
  openDbService: (options?: {
    env?: EnvMap | undefined;
    path?: string | undefined;
    initialInspection?: DatabaseInspectionResult | undefined;
  }) => Promise<DatabaseService>;
  getActiveDb: () => DatabaseService | undefined;
  openStore: (options?: {
    env?: EnvMap | undefined;
  }) => Promise<LighthouseStore>;
  closeStore: () => Promise<void>;
}

export interface CliExecutionState {
  exitCode: number;
  daemonStarted: boolean;
  daemonInstance?: DaemonInstance | undefined;
}

export class CliPreflightError extends Schema.TaggedError<
  CliPreflightError,
  { readonly brand: unique symbol }
>()("CliPreflightError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  readonly code = "DATABASE_PREFLIGHT_FAILED" as const;
}

export function withObservability<A, E, R>(
  eff: Effect.Effect<A, E, R>,
  env: EnvMap,
  writeStderr: (text: string) => Effect.Effect<void>,
  stderrColor: boolean,
  state: CliExecutionState,
): Effect.Effect<A, E | CliPreflightError, R> {
  return Effect.gen(function* () {
    const obsResult = yield* resolveObservabilityConfig(env).pipe(
      Effect.result,
    );
    if (obsResult._tag === "Failure") {
      const message = obsResult.failure.message;
      state.exitCode = 1;
      return yield* writeStderr(formatStderrError(message, stderrColor)).pipe(
        Effect.andThen(
          Effect.fail(
            new CliPreflightError({
              message,
              cause: obsResult.failure,
            }),
          ),
        ),
      );
    }
    return yield* eff.pipe(
      Effect.provide(createObservabilityLayer(obsResult.success)),
    );
  });
}

function createDbManagedInstance(
  path: string | undefined,
  env: EnvMap,
  initialInspection: DatabaseInspectionResult | undefined,
  createManagedDatabase: typeof CreateManagedDatabaseFn,
): ManagedDatabase {
  return createManagedDatabase({
    ...(path !== undefined ? { path } : {}),
    env,
    ...(initialInspection !== undefined ? { initialInspection } : {}),
  });
}

function canonicalizeTargetPath(
  rawTargetPath: string,
  platformLayer: typeof BunServicesType.layer,
): Promise<string> {
  return rawTargetPath === ":memory:"
    ? Promise.resolve(rawTargetPath)
    : Effect.runPromise(
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs
            .realPath(rawTargetPath)
            .pipe(Effect.catch(() => Effect.succeed(rawTargetPath))),
        ).pipe(Effect.provide(platformLayer)),
      );
}

export function createLazyLighthouseStoreEffect(
  defaultEnv: EnvMap,
): LazyLighthouseStore {
  let activeDb: ManagedDatabase | null = null;
  let activeDbPath: string | null = null;

  const closeStore = async (): Promise<void> => {
    if (activeDb !== null) {
      const handle = activeDb;
      activeDb = null;
      activeDbPath = null;
      await handle.dispose();
    }
  };

  const openDbService: LazyLighthouseStore["openDbService"] = async (
    options,
  ) => {
    const env = options?.env ?? defaultEnv;
    const customPath = options?.path;
    const [
      { createManagedDatabase, resolveDatabaseTargetPath },
      { BunServices },
    ] = await Promise.all([
      import("@devtools/db"),
      import("@effect/platform-bun"),
    ]);
    const rawTargetPath = await resolveDatabaseTargetPath({
      ...(customPath !== undefined ? { customPath } : {}),
      env,
    });
    const targetPath = await canonicalizeTargetPath(
      rawTargetPath,
      BunServices.layer,
    );
    if (activeDb !== null && activeDbPath === targetPath) {
      return activeDb.db;
    }
    await closeStore();
    const managed = createDbManagedInstance(
      customPath,
      env,
      options?.initialInspection,
      createManagedDatabase,
    );
    activeDb = managed;
    activeDbPath = targetPath;
    return managed.db;
  };

  const openStore = async (options?: {
    env?: EnvMap | undefined;
  }): Promise<LighthouseStore> => {
    const env = options?.env ?? defaultEnv;
    const [db, { createLighthouseStore }] = await Promise.all([
      openDbService({ env }),
      import("@devtools/lighthouse/wiring"),
    ]);
    return createLighthouseStore({ db, env });
  };

  return {
    openDbService,
    getActiveDb: () => activeDb?.db,
    openStore,
    closeStore,
  };
}

export function defaultCheckLiveDaemon(env?: EnvMap): Promise<boolean> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const { BunDbPlatformLayer, readLiveDaemonInfo, resolveDaemonPidPath } =
        yield* Effect.promise(() => import("@devtools/db"));
      const pidDir = yield* resolveDaemonPidPath({ env: env ?? {} }).pipe(
        Effect.provide(BunDbPlatformLayer),
      );
      const info = yield* readLiveDaemonInfo(pidDir).pipe(
        Effect.provide(BunDbPlatformLayer),
      );
      return info !== null;
    }),
  );
}

export function runDatabasePreflightEffect(
  mode: Exclude<DatabaseAccessMode, "none">,
  env: EnvMap,
  openDbService: LazyLighthouseStore["openDbService"],
  shouldPreflight: boolean,
  writeStderr: (text: string) => Effect.Effect<void>,
  stderrColor: boolean,
  state: CliExecutionState,
): Effect.Effect<void, CliPreflightError> {
  if (!shouldPreflight) {
    return Effect.void;
  }
  return Effect.gen(function* () {
    const {
      assertInspectionCompatible,
      BunDbPlatformLayer,
      inspectDatabase,
      makeOutdatedDatabaseError,
      resolveDatabaseTargetPath,
    } = yield* Effect.promise(() => import("@devtools/db"));

    const targetPath = yield* Effect.tryPromise({
      try: () => resolveDatabaseTargetPath({ env }),
      catch: (err) =>
        new CliPreflightError({
          message: err instanceof Error ? err.message : String(err),
          cause: err,
        }),
    });
    if (targetPath === ":memory:") {
      return undefined;
    }

    const inspection = yield* inspectDatabase({ path: targetPath, mode }).pipe(
      Effect.provide(BunDbPlatformLayer),
    );
    yield* Effect.try({
      try: () => {
        assertInspectionCompatible(inspection);
      },
      catch: (err) =>
        new CliPreflightError({
          message: err instanceof Error ? err.message : String(err),
          cause: err,
        }),
    });

    if (inspection.status !== "outdated") {
      return undefined;
    }
    if (mode === "read") {
      return yield* Effect.fail(makeOutdatedDatabaseError(inspection));
    }
    const dbService = yield* Effect.tryPromise({
      try: () =>
        openDbService({
          path: inspection.path,
          env,
          initialInspection: inspection,
        }),
      catch: (err) =>
        new CliPreflightError({
          message: err instanceof Error ? err.message : String(err),
          cause: err,
        }),
    });
    yield* dbService.ensureReady;
    return undefined;
  }).pipe(
    Effect.provide(createObservabilityLayerFromEnv(env)),
    Effect.catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      state.exitCode = 1;
      return writeStderr(formatStderrError(message, stderrColor)).pipe(
        Effect.andThen(
          Effect.fail(new CliPreflightError({ message, cause: err })),
        ),
      );
    }),
  );
}
