import type { EnvMap } from "@devtools/core";
import {
  findWorkspaceRootEffect,
  formatSpanName,
  getHostHomeDir,
  getHostTempDir,
  isStandaloneRuntime,
  normalizeOptionalEnvString,
  readOptionalEnvStringsEffect,
} from "@devtools/core/node";
import { BunServices } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Configuration seam options for {@link resolveArtifactsDir} and {@link resolveArtifactsDirEffect}.
 *
 * @remarks
 * Allows callers and unit tests to inject an explicit directory, working directory
 * provider, standalone runtime flag, or isolated environment variable map without mutating `process.env`.
 */
export interface ResolveArtifactsDirOptions {
  /** Explicit filesystem directory override. */
  customDir?: string | undefined;
  /** Explicit environment variable map (defaults to `{}`; never reads `process.env`). */
  env?: EnvMap | undefined;
  /** Callback returning the simulated current working directory. */
  cwd?: (() => string) | undefined;
  /** Optional standalone binary runtime seam overriding `Bun.isStandaloneExecutable`. */
  isStandalone?: boolean | undefined;
}

interface NormalizedArtifactsInput {
  readonly customDir: string | undefined;
  readonly env: EnvMap;
  readonly cwd: string;
  readonly isStandalone: boolean | undefined;
}

const ARTIFACTS_ENV_KEYS = [
  "DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR",
  "NODE_ENV",
  "BUN_ENV",
] as const;

function normalizeArtifactsInput(
  customDirOrOptions?: string | ResolveArtifactsDirOptions,
  maybeEnv?: EnvMap,
): NormalizedArtifactsInput {
  if (typeof customDirOrOptions === "object") {
    return {
      customDir: customDirOrOptions.customDir,
      env: customDirOrOptions.env ?? {},
      cwd: customDirOrOptions.cwd ? customDirOrOptions.cwd() : process.cwd(),
      isStandalone: customDirOrOptions.isStandalone,
    };
  }
  return {
    customDir: customDirOrOptions,
    env: maybeEnv ?? {},
    cwd: process.cwd(),
    isStandalone: undefined,
  };
}

const resolveStaticArtifactsTierEffect = Effect.fnUntraced(function* (
  input: NormalizedArtifactsInput,
  pathService: Path.Path,
) {
  const envConfig = yield* readOptionalEnvStringsEffect(
    input.env,
    ARTIFACTS_ENV_KEYS,
  );
  const rawOverride =
    normalizeOptionalEnvString(input.customDir) ??
    envConfig.DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR;
  if (rawOverride !== undefined && rawOverride.length > 0) {
    return pathService.resolve(input.cwd, rawOverride);
  }
  if (envConfig.NODE_ENV === "test" || envConfig.BUN_ENV === "test") {
    return pathService.join(getHostTempDir(), "devtools-tests", "lighthouse");
  }
  if (
    isStandaloneRuntime(input.isStandalone) ||
    envConfig.NODE_ENV === "production"
  ) {
    return pathService.join(
      getHostHomeDir(),
      ".devtools",
      "artifacts",
      "lighthouse",
    );
  }
  return null;
});

/**
 * Effect-native resolver for the target Lighthouse artifacts directory without creating directories on disk.
 */
export const resolveArtifactsTargetDirEffect = Effect.fn(
  formatSpanName("lighthouse", "artifacts.target"),
)(function* (
  customDirOrOptions?: string | ResolveArtifactsDirOptions,
  maybeEnv?: EnvMap,
) {
  const pathService = yield* Path.Path;
  const input = normalizeArtifactsInput(customDirOrOptions, maybeEnv);
  const staticTier = yield* resolveStaticArtifactsTierEffect(
    input,
    pathService,
  );
  if (staticTier !== null) {
    return staticTier;
  }
  const root = (yield* findWorkspaceRootEffect(input.cwd)) ?? input.cwd;
  return pathService.resolve(root, ".devtools", "artifacts", "lighthouse");
});

function runWithBunServices<A, E>(
  effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
): Promise<A> {
  return Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
}

/**
 * Resolves the target directory path for cold Lighthouse Report Artifacts (`report.json` and `report.html`)
 * without creating directories on disk.
 *
 * Uses a 4-tier precedence waterfall:
 * 1. Explicit `customDir` argument or `DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR` environment variable.
 * 2. Ephemeral test directory (`<tmpdir>/devtools-tests/lighthouse`) when `NODE_ENV` or `BUN_ENV` is `"test"`.
 * 3. User home directory `~/.devtools/artifacts/lighthouse` in compiled standalone binaries or production.
 * 4. Workspace-anchored `.devtools/artifacts/lighthouse` in local development.
 *
 * @remarks
 * Thin Promise adapter over {@link resolveArtifactsTargetDirEffect}.
 *
 * @param customDirOrOptions - Optional explicit directory string or {@link ResolveArtifactsDirOptions} seam object.
 * @param maybeEnv - Optional environment map when the first argument is a directory path string.
 * @returns Promise resolving to the absolute filesystem path to the Lighthouse artifacts directory.
 */
export function resolveArtifactsTargetDir(
  customDirOrOptions?: string | ResolveArtifactsDirOptions,
  maybeEnv?: EnvMap,
): Promise<string> {
  return runWithBunServices(
    resolveArtifactsTargetDirEffect(customDirOrOptions, maybeEnv),
  );
}

/**
 * Effect-native resolver that ensures the target Lighthouse artifacts directory exists on disk.
 */
export const resolveArtifactsDirEffect = Effect.fn(
  formatSpanName("lighthouse", "artifacts.ensure"),
)(function* (
  customDirOrOptions?: string | ResolveArtifactsDirOptions,
  maybeEnv?: EnvMap,
) {
  const fs = yield* FileSystem.FileSystem;
  const dirPath = yield* resolveArtifactsTargetDirEffect(
    customDirOrOptions,
    maybeEnv,
  );
  const exists = yield* fs
    .exists(dirPath)
    .pipe(Effect.catch(() => Effect.succeed(false)));
  if (!exists) {
    yield* fs.makeDirectory(dirPath, { recursive: true });
  }
  return dirPath;
});

/**
 * Resolves and ensures the target directory for cold Lighthouse Report Artifacts
 * (`report.json` and `report.html`) exists on disk.
 *
 * @remarks
 * Thin Promise adapter over {@link resolveArtifactsDirEffect}. Automatically creates
 * the resolved directory on disk. Call {@link resolveArtifactsTargetDir} on read-only
 * paths to avoid creating directories.
 *
 * @param customDirOrOptions - Optional explicit directory string or {@link ResolveArtifactsDirOptions} seam object.
 * @param maybeEnv - Optional environment map when the first argument is a directory path string.
 * @returns Promise resolving to the absolute filesystem path of the Lighthouse artifacts directory.
 */
export function resolveArtifactsDir(
  customDirOrOptions?: string | ResolveArtifactsDirOptions,
  maybeEnv?: EnvMap,
): Promise<string> {
  return runWithBunServices(
    resolveArtifactsDirEffect(customDirOrOptions, maybeEnv),
  );
}

/**
 * Effect-native canonical path lookup for `artifactsDir`, returning `null` when unavailable on disk.
 */
export const resolveCanonicalArtifactsDirEffect = Effect.fnUntraced(function* (
  artifactsDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  return yield* fs
    .realPath(pathService.resolve(artifactsDir))
    .pipe(Effect.catch(() => Effect.succeed(null)));
});

/**
 * Resolves the canonical filesystem path of `artifactsDir`, or `null` when it
 * does not exist or cannot be resolved via `FileSystem.realPath`.
 *
 * @param artifactsDir - Configured Lighthouse artifacts root directory.
 * @returns Promise resolving to the canonical absolute path or `null` if unavailable on disk.
 */
export function resolveCanonicalArtifactsDir(
  artifactsDir: string,
): Promise<string | null> {
  return runWithBunServices(resolveCanonicalArtifactsDirEffect(artifactsDir));
}

/**
 * Effect-native symlink-confinement check verifying `htmlReportPath` is a regular file
 * strictly inside `artifactsDir`.
 */
export const resolveSafeHtmlReportPathEffect = Effect.fnUntraced(function* (
  htmlReportPath: string,
  artifactsDir: string,
  preResolvedCanonicalBase?: string | null,
) {
  if (!htmlReportPath) {
    return null;
  }
  const canonicalBase =
    preResolvedCanonicalBase !== undefined
      ? preResolvedCanonicalBase
      : yield* resolveCanonicalArtifactsDirEffect(artifactsDir);
  if (canonicalBase === null) {
    return null;
  }
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  return yield* Effect.gen(function* () {
    const canonicalTarget = yield* fs.realPath(
      pathService.resolve(htmlReportPath),
    );
    if (!canonicalTarget.startsWith(canonicalBase + pathService.sep)) {
      return null;
    }
    const info = yield* fs.stat(canonicalTarget);
    return info.type === "File" ? canonicalTarget : null;
  }).pipe(Effect.catch(() => Effect.succeed(null)));
});

/**
 * Resolves and verifies that an HTML report path exists as a regular file strictly
 * inside `artifactsDir` after canonical symlink resolution.
 *
 * @param htmlReportPath - Stored `html_report_path` value from SQLite.
 * @param artifactsDir - Canonical artifacts root directory.
 * @param preResolvedCanonicalBase - Optional canonical path from {@link resolveCanonicalArtifactsDir} to hoist repeated lookups across rows.
 * @returns Promise resolving to the canonical filesystem path if confined and readable as a file, or `null` otherwise.
 */
export function resolveSafeHtmlReportPath(
  htmlReportPath: string,
  artifactsDir: string,
  preResolvedCanonicalBase?: string | null,
): Promise<string | null> {
  return runWithBunServices(
    resolveSafeHtmlReportPathEffect(
      htmlReportPath,
      artifactsDir,
      preResolvedCanonicalBase,
    ),
  );
}
