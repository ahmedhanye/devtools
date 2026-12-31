import type { EnvMap } from "@devtools/core";
import {
  findWorkspaceRootEffect,
  getHostHomeDir,
  isStandaloneRuntime,
  normalizeOptionalEnvString,
  readOptionalEnvStrings,
  readOptionalEnvStringsEffect,
} from "@devtools/core/node";
import { BunFileSystem, BunPath } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

const configPlatformLayer: Layer.Layer<FileSystem.FileSystem | Path.Path> =
  Layer.mergeAll(BunFileSystem.layer, BunPath.layer);

function getDefaultPathService(): Path.Path {
  return Effect.runSync(
    Effect.map(Path.Path, (service) => service).pipe(
      Effect.provide(BunPath.layer),
    ),
  );
}

const DB_ENV_KEYS = [
  "DEVTOOLS_DB_PATH",
  "DATABASE_URL",
  "NODE_ENV",
  "BUN_ENV",
] as const;

/**
 * Configuration seam options for {@link resolveDatabaseTargetPath} and {@link resolveDatabasePath}.
 *
 * @remarks
 * Allows callers and unit tests to inject an explicit path, isolated environment
 * variable map, working directory provider, or standalone runtime flag without
 * mutating global process state.
 */
export interface ResolveDatabasePathOptions {
  /** Explicit filesystem path or `":memory:"` override. */
  customPath?: string | undefined;
  /** Force an isolated in-memory database (`":memory:"`), overriding environment and path defaults. */
  memory?: boolean | undefined;
  /** Explicit environment variable map (defaults to `{}`; never reads `process.env`). */
  env?: EnvMap | undefined;
  /** Optional working directory getter seam overriding `process.cwd()`. */
  cwd?: (() => string) | undefined;
  /** Optional standalone binary runtime seam overriding `Bun.isStandaloneExecutable`. */
  isStandalone?: boolean | undefined;
}

/**
 * Canonicalizes an existing filesystem path via Effect `FileSystem.realPath`,
 * returning the input unchanged for `":memory:"` or paths that cannot be resolved yet.
 */
export const canonicalizeExistingPath = Effect.fnUntraced(function* (
  targetPath: string,
) {
  if (targetPath === ":memory:") {
    return targetPath;
  }
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .realPath(targetPath)
    .pipe(Effect.catch(() => Effect.succeed(targetPath)));
});

/**
 * Checks whether `targetPath` exists, treating platform errors as `false`.
 */
export const fsExistsSafe = Effect.fnUntraced(function* (targetPath: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .exists(targetPath)
    .pipe(Effect.catch(() => Effect.succeed(false)));
});

/**
 * Removes `targetPath` forcefully while ignoring concurrent deletion or permission races.
 */
export const fsRemoveSafe = Effect.fnUntraced(function* (targetPath: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs
    .remove(targetPath, { force: true })
    .pipe(Effect.catch(() => Effect.void));
});

/**
 * Ensures the parent directory of a file-backed SQLite database exists on disk
 * using Effect `FileSystem` and `Path`.
 *
 * @remarks
 * `bun:sqlite` throws `SQLITE_CANTOPEN` when opening a database file whose parent
 * directory has not been created yet.
 */
export const ensureParentDirectory = Effect.fnUntraced(function* (
  filePath: string,
) {
  if (filePath === ":memory:") {
    return filePath;
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = path.dirname(filePath);
  const exists = yield* fsExistsSafe(dir);
  if (!exists) {
    yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.orDie);
  }
  return filePath;
});

/**
 * Normalizes the overloaded arguments accepted by {@link resolveDatabaseTargetPath}.
 */
function normalizeResolutionInput(
  customPathOrOptions?: string | ResolveDatabasePathOptions,
  maybeEnv?: EnvMap,
): ResolveDatabasePathOptions & { env: EnvMap } {
  if (typeof customPathOrOptions === "object") {
    return {
      ...customPathOrOptions,
      env: customPathOrOptions.env ?? {},
    };
  }
  return {
    customPath: customPathOrOptions,
    env: maybeEnv ?? {},
  };
}

function resolveExplicitDatabasePath(
  input: ResolveDatabasePathOptions & { env: EnvMap },
  envConfig: Partial<Record<(typeof DB_ENV_KEYS)[number], string | undefined>>,
  pathService: Path.Path,
  currentCwd: string,
): string | null {
  const envPath =
    normalizeOptionalEnvString(input.customPath) ??
    envConfig.DEVTOOLS_DB_PATH ??
    envConfig.DATABASE_URL;
  if (envPath === undefined || envPath.length === 0) {
    return null;
  }
  return envPath === ":memory:"
    ? ":memory:"
    : pathService.resolve(currentCwd, envPath);
}

/**
 * Resolves the static (non-workspace-discovery) tiers of database path resolution.
 * Returns `null` when local development requires workspace root lookup.
 */
function resolveStaticDatabaseTargetPathFromEnv(
  input: ResolveDatabasePathOptions & { env: EnvMap },
  envConfig: Partial<Record<(typeof DB_ENV_KEYS)[number], string | undefined>>,
  pathService: Path.Path,
  currentCwd: string,
): string | null {
  if (input.memory === true) {
    return ":memory:";
  }

  const explicit = resolveExplicitDatabasePath(
    input,
    envConfig,
    pathService,
    currentCwd,
  );
  if (explicit !== null) {
    return explicit;
  }

  // 2. Automated test environment
  if (envConfig.NODE_ENV === "test" || envConfig.BUN_ENV === "test") {
    return ":memory:";
  }

  // 3. Standalone compiled executable or production default: ~/.devtools/devtools.db
  if (
    isStandaloneRuntime(input.isStandalone) ||
    envConfig.NODE_ENV === "production"
  ) {
    return pathService.join(getHostHomeDir(), ".devtools", "devtools.db");
  }

  return null;
}

function resolveStaticDatabaseTargetPath(
  input: ResolveDatabasePathOptions & { env: EnvMap },
  pathService: Path.Path,
  currentCwd: string,
): string | null {
  if (input.memory === true) {
    return ":memory:";
  }
  const envConfig = readOptionalEnvStrings(input.env, DB_ENV_KEYS);
  return resolveStaticDatabaseTargetPathFromEnv(
    input,
    envConfig,
    pathService,
    currentCwd,
  );
}

/**
 * Synchronously computes the initial SQLite target path for `createManagedDatabase`
 * before the first Effect execution canonicalizes the workspace root and symlinks.
 *
 * @remarks
 * Uses `BunPath.layer` for explicit `options.path`, env overrides, test, and
 * standalone/production tiers, and falls back to `<cwd>/.devtools/devtools.db` in
 * local development until `makeDatabase` runs `findWorkspaceRootEffect`.
 */
export function resolveInitialDatabasePath(
  customPathOrOptions?: string | ResolveDatabasePathOptions,
  maybeEnv?: EnvMap,
): string {
  const input = normalizeResolutionInput(customPathOrOptions, maybeEnv);
  const pathService = getDefaultPathService();
  const currentCwd = input.cwd ? input.cwd() : process.cwd();
  const staticTier = resolveStaticDatabaseTargetPath(
    input,
    pathService,
    currentCwd,
  );
  if (staticTier !== null) {
    return staticTier;
  }
  return pathService.resolve(currentCwd, ".devtools", "devtools.db");
}

/**
 * Effect-native resolver computing the SQLite database target path without creating
 * directories on disk.
 *
 * @remarks
 * Reads environment variables exclusively from the explicit `env` seam through
 * `ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true })`, treating
 * empty or whitespace-only `DEVTOOLS_DB_PATH` / `DATABASE_URL` values as unset.
 */
export const resolveDatabaseTargetPathEffect = Effect.fn(
  "db.resolveDatabaseTargetPath",
)(function* (
  customPathOrOptions?: string | ResolveDatabasePathOptions,
  maybeEnv?: EnvMap,
) {
  const input = normalizeResolutionInput(customPathOrOptions, maybeEnv);
  const pathService = yield* Path.Path;
  const currentCwd = input.cwd ? input.cwd() : process.cwd();
  const envConfig = yield* readOptionalEnvStringsEffect(input.env, DB_ENV_KEYS);
  const staticTier = resolveStaticDatabaseTargetPathFromEnv(
    input,
    envConfig,
    pathService,
    currentCwd,
  );
  if (staticTier !== null) {
    return staticTier;
  }
  // 4. Local Development (in-repo database anchored to workspace root)
  const root = (yield* findWorkspaceRootEffect(currentCwd)) ?? currentCwd;
  return pathService.resolve(root, ".devtools", "devtools.db");
});

/**
 * Computes the resolved SQLite database target path without creating directories on disk.
 *
 * @remarks
 * Thin Promise adapter over {@link resolveDatabaseTargetPathEffect}. Reads
 * environment variables exclusively from the explicit `env` seam through
 * `ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true })`, treating
 * empty or whitespace-only `DEVTOOLS_DB_PATH` / `DATABASE_URL` values as unset.
 *
 * @param customPathOrOptions - Optional explicit path string or {@link ResolveDatabasePathOptions} seam object.
 * @param maybeEnv - Optional environment map when the first argument is a path string.
 * @returns Promise resolving to the absolute filesystem path to the SQLite database file, or `":memory:"`.
 */
export async function resolveDatabaseTargetPath(
  customPathOrOptions?: string | ResolveDatabasePathOptions,
  maybeEnv?: EnvMap,
): Promise<string> {
  return Effect.runPromise(
    resolveDatabaseTargetPathEffect(customPathOrOptions, maybeEnv).pipe(
      Effect.provide(configPlatformLayer),
    ),
  );
}

/**
 * Resolves the target SQLite database path using a 4-tier precedence waterfall and
 * ensures the parent directory exists for file-backed paths.
 */
export const resolveDatabasePath = Effect.fn("db.resolveDatabasePath")(
  function* (
    customPathOrOptions?: string | ResolveDatabasePathOptions,
    maybeEnv?: EnvMap,
  ) {
    return yield* ensureParentDirectory(
      yield* resolveDatabaseTargetPathEffect(customPathOrOptions, maybeEnv),
    );
  },
);
