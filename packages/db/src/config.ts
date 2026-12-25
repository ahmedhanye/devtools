import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { EnvMap } from "@devtools/core";
import { findWorkspaceRoot, isStandaloneRuntime } from "@devtools/core/node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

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
  customPath?: string;
  /** Force an isolated in-memory database (`":memory:"`), overriding environment and path defaults. */
  memory?: boolean;
  /** Isolated environment variable map overriding `process.env`. */
  env?: EnvMap;
  /** Optional working directory getter seam overriding `process.cwd()`. */
  cwd?: () => string;
  /** Optional standalone binary runtime seam overriding `Bun.isStandaloneExecutable`. */
  isStandalone?: boolean;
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
): {
  customPath?: string;
  memory?: boolean;
  env: EnvMap;
  cwd?: () => string;
  isStandalone?: boolean;
} {
  if (typeof customPathOrOptions === "object" && customPathOrOptions !== null) {
    return {
      customPath: customPathOrOptions.customPath,
      memory: customPathOrOptions.memory,
      env: customPathOrOptions.env ?? process.env,
      cwd: customPathOrOptions.cwd,
      isStandalone: customPathOrOptions.isStandalone,
    };
  }
  return {
    customPath: customPathOrOptions,
    env: maybeEnv ?? process.env,
  };
}

/**
 * Computes the resolved SQLite database target path without creating directories on disk.
 *
 * @remarks
 * Remains synchronous so `packages/db/drizzle.config.ts` and `drizzle-kit check`
 * can import it directly without starting an Effect runtime.
 *
 * @param customPathOrOptions - Optional explicit path string or {@link ResolveDatabasePathOptions} seam object.
 * @param maybeEnv - Optional environment map when the first argument is a path string.
 * @returns Resolved absolute filesystem path to the SQLite database file, or `":memory:"`.
 */
export function resolveDatabaseTargetPath(
  customPathOrOptions?: string | ResolveDatabasePathOptions,
  maybeEnv?: EnvMap,
): string {
  const {
    customPath,
    memory,
    env: currentEnv,
    cwd: customCwd,
    isStandalone,
  } = normalizeResolutionInput(customPathOrOptions, maybeEnv);

  if (memory === true) {
    return ":memory:";
  }

  const currentCwd = customCwd ? customCwd() : process.cwd();

  // 1. Explicit override via argument or environment variable
  const envPath =
    customPath ?? currentEnv.DEVTOOLS_DB_PATH ?? currentEnv.DATABASE_URL;
  if (envPath) {
    return envPath === ":memory:" ? ":memory:" : resolve(currentCwd, envPath);
  }

  // 2. Automated test environment
  if (currentEnv.NODE_ENV === "test" || currentEnv.BUN_ENV === "test") {
    return ":memory:";
  }

  // 3. Standalone compiled executable or production default: ~/.devtools/devtools.db
  if (
    isStandaloneRuntime(isStandalone) ||
    currentEnv.NODE_ENV === "production"
  ) {
    return join(homedir(), ".devtools", "devtools.db");
  }

  // 4. Local Development (in-repo database anchored to workspace root)
  const root = findWorkspaceRoot(currentCwd) ?? currentCwd;
  return resolve(root, ".devtools", "devtools.db");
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
      resolveDatabaseTargetPath(customPathOrOptions, maybeEnv),
    );
  },
);
