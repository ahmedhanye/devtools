import type { EnvMap } from "@devtools/core";
import { formatSpanName } from "@devtools/core/node";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type { ChildProcessSpawner } from "effect/process";
import * as Schema from "effect/Schema";

import {
  resolveChromePathOverride,
  resolvePlatform,
  type BrowserConfigSeam,
} from "./config";
import {
  probeAlternativeBrowsersEffect,
  probeManagedCacheEffect,
  probeSystemInstallationsEffect,
  probeToolCachesEffect,
  verifyBrowserExecutableEffect,
  type CandidateBrowser,
  type ProbeAlternativeBrowsersOptions,
  type VerificationResult,
} from "./detector";
import {
  BrowserAbortedError,
  BrowserNotFoundError,
  InvalidBrowserPathError,
  type BrowserOperationError,
  makeBrowserNotFoundError,
  makeInvalidBrowserPathError,
  runAbortableBrowserEffect,
  toBrowserOperationError,
  withAbortSignal,
} from "./errors";
import type {
  BrowserResolution,
  BrowserSource,
  BrowserStatus,
  ResolveBrowserOptions,
} from "./types";

/**
 * Union of typed errors produced by {@link resolveBrowserPathEffect}.
 */
export type BrowserResolveError =
  | BrowserNotFoundError
  | InvalidBrowserPathError
  | BrowserAbortedError
  | BrowserOperationError;

/**
 * Injectable probe dependencies for {@link resolveBrowserPath} and {@link getBrowserStatus}.
 *
 * @remarks
 * Enables deterministic testing of every tier in the browser resolution waterfall
 * without scanning the host machine's filesystem.
 */
export interface WaterfallDependencies {
  /** Overrides Tier 2.1 managed browser cache probing. */
  probeManagedCache?:
    | ((
        cacheDir?: string,
        env?: EnvMap,
        timeoutMs?: number,
        signal?: AbortSignal,
      ) => Promise<{ path: string; version: string } | null>)
    | undefined;
  /** Overrides Tier 2.2 system Chrome/Chromium discovery. */
  probeSystemInstallations?: (() => Promise<string[]>) | undefined;
  /** Overrides Tier 2.3 alternative Chromium browser (Edge, Brave) discovery. */
  probeAlternativeBrowsers?:
    | ((
        optionsOrEnv?: ProbeAlternativeBrowsersOptions | EnvMap,
        platformOverride?: string,
      ) => Promise<Array<CandidateBrowser<"edge" | "brave">>>)
    | undefined;
  /** Overrides Tier 2.4 Playwright and Puppeteer cache discovery. */
  probeToolCaches?:
    | ((
        home?: string,
        envOrSeam?: EnvMap | BrowserConfigSeam,
      ) => Promise<Array<CandidateBrowser<"playwright" | "puppeteer">>>)
    | undefined;
  /** Overrides `--version` binary verification. */
  verifyBrowserExecutable?:
    | ((
        path: string,
        timeoutMs?: number,
        signal?: AbortSignal,
      ) => Promise<VerificationResult>)
    | undefined;
}

function toResolveError(err: unknown): BrowserResolveError {
  if (
    Schema.is(BrowserNotFoundError)(err) ||
    Schema.is(InvalidBrowserPathError)(err) ||
    Schema.is(BrowserAbortedError)(err)
  ) {
    return err;
  }
  return toBrowserOperationError(err);
}

type VerifyEffectFn = (
  path: string,
  timeoutMs: number,
  signal?: AbortSignal,
) => Effect.Effect<
  VerificationResult,
  BrowserResolveError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
>;

function makeVerifyEffect(
  deps: WaterfallDependencies | undefined,
  platformName: string,
): VerifyEffectFn {
  const customVerify = deps?.verifyBrowserExecutable;
  if (customVerify) {
    return (candidatePath, ms, sig) =>
      Effect.tryPromise({
        try: () => customVerify(candidatePath, ms, sig),
        catch: toResolveError,
      });
  }
  return (candidatePath, ms) =>
    verifyBrowserExecutableEffect(candidatePath, {
      timeoutMs: ms,
      platformName,
    });
}

/**
 * Iterates through candidate browser paths in order and returns the first candidate that passes verification.
 */
const findFirstRunnableCandidateEffect = (
  candidates: Array<{ path: string; source: BrowserSource }>,
  verify: VerifyEffectFn,
  timeoutMs: number,
  signal?: AbortSignal,
): Effect.Effect<
  BrowserResolution | null,
  BrowserResolveError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    for (const candidate of candidates) {
      const check = yield* verify(candidate.path, timeoutMs, signal);
      if (
        check.valid &&
        check.version !== undefined &&
        check.version.length > 0
      ) {
        return {
          executablePath: candidate.path,
          version: check.version,
          source: candidate.source,
        };
      }
    }
    return null;
  });

/**
 * Verifies an explicit browser path or fails with {@link InvalidBrowserPathError} immediately on failure.
 */
const verifyExplicitCandidateOrFailEffect = (
  candidatePath: string,
  verify: VerifyEffectFn,
  timeoutMs: number,
  signal?: AbortSignal,
): Effect.Effect<
  BrowserResolution,
  BrowserResolveError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const check = yield* verify(candidatePath, timeoutMs, signal);
    if (
      check.valid &&
      check.version !== undefined &&
      check.version.length > 0
    ) {
      return {
        executablePath: candidatePath,
        version: check.version,
        source: "explicit" as const,
      };
    }
    return yield* Effect.fail(
      makeInvalidBrowserPathError(
        candidatePath,
        "path does not exist, is not executable, or failed the --version check",
      ),
    );
  });

/**
 * Evaluates Tier 1 explicit browser path overrides (`options.chromePath`, `DEVTOOLS_CHROME_PATH`, `CHROME_PATH`).
 */
const resolveExplicitTierEffect = (
  options: ResolveBrowserOptions | undefined,
  seam: BrowserConfigSeam,
  verify: VerifyEffectFn,
  timeoutMs: number,
): Effect.Effect<
  BrowserResolution | null,
  BrowserResolveError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> => {
  if (options && "chromePath" in options && options.chromePath !== undefined) {
    const rawPath = options.chromePath;
    const trimmedPath = typeof rawPath === "string" ? rawPath.trim() : "";
    if (trimmedPath.length === 0) {
      return Effect.fail(
        makeInvalidBrowserPathError(
          rawPath,
          "explicit --chrome-path cannot be empty or whitespace",
        ),
      );
    }
    return verifyExplicitCandidateOrFailEffect(
      trimmedPath,
      verify,
      timeoutMs,
      options.signal,
    );
  }

  const envPath = resolveChromePathOverride(seam);
  return envPath !== undefined && envPath.length > 0
    ? verifyExplicitCandidateOrFailEffect(
        envPath,
        verify,
        timeoutMs,
        options?.signal,
      )
    : Effect.succeed(null);
};

const resolveManagedCacheTierEffect = (
  options: ResolveBrowserOptions | undefined,
  deps: WaterfallDependencies | undefined,
  timeoutMs: number,
): Effect.Effect<
  BrowserResolution | null,
  BrowserResolveError,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const customProbe = deps?.probeManagedCache;
    const cacheHit = customProbe
      ? yield* Effect.tryPromise({
          try: () =>
            customProbe(
              options?.cacheDir,
              options?.env,
              timeoutMs,
              options?.signal,
            ),
          catch: toResolveError,
        })
      : yield* probeManagedCacheEffect(
          options?.cacheDir,
          options?.env,
          timeoutMs,
        );
    return cacheHit
      ? {
          executablePath: cacheHit.path,
          version: cacheHit.version,
          source: "managed-cache" as const,
        }
      : null;
  });

/**
 * Probes Tier 2 system, alternative, and tool-cache browser candidates sequentially.
 */
const probeFallbackCandidatesEffect = (
  seam: BrowserConfigSeam,
  signal: AbortSignal | undefined,
  deps: WaterfallDependencies | undefined,
  verify: VerifyEffectFn,
  timeoutMs: number,
): Effect.Effect<
  BrowserResolution | null,
  BrowserResolveError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const customSystem = deps?.probeSystemInstallations;
    const systemPaths = customSystem
      ? yield* Effect.tryPromise({
          try: () => customSystem(),
          catch: toResolveError,
        })
      : yield* probeSystemInstallationsEffect();
    const systemHit = yield* findFirstRunnableCandidateEffect(
      systemPaths.map((path) => ({ path, source: "system" as const })),
      verify,
      timeoutMs,
      signal,
    );
    if (systemHit) return systemHit;

    const customAlt = deps?.probeAlternativeBrowsers;
    const altCandidates = customAlt
      ? yield* Effect.tryPromise({
          try: () => customAlt({ seam }),
          catch: toResolveError,
        })
      : yield* probeAlternativeBrowsersEffect({ seam });
    const altHit = yield* findFirstRunnableCandidateEffect(
      altCandidates,
      verify,
      timeoutMs,
      signal,
    );
    if (altHit) return altHit;

    const customToolCaches = deps?.probeToolCaches;
    const toolCandidates = customToolCaches
      ? yield* Effect.tryPromise({
          try: () => customToolCaches(undefined, seam),
          catch: toResolveError,
        })
      : yield* probeToolCachesEffect(undefined, seam);
    return yield* findFirstRunnableCandidateEffect(
      toolCandidates,
      verify,
      timeoutMs,
      signal,
    );
  });

/**
 * Resolves a verified Chromium-compatible browser executable using the 3-tier waterfall
 * as a composable Effect program.
 */
export const resolveBrowserPathEffect = (
  options?: ResolveBrowserOptions,
  deps?: WaterfallDependencies,
): Effect.Effect<
  BrowserResolution,
  BrowserResolveError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  withAbortSignal(
    "resolution",
    options?.signal,
    Effect.gen(function* () {
      const seam: BrowserConfigSeam = { env: options?.env };
      const timeoutMs = options?.timeoutMs ?? 3000;
      const verify = makeVerifyEffect(deps, resolvePlatform(seam));

      const explicitHit = yield* resolveExplicitTierEffect(
        options,
        seam,
        verify,
        timeoutMs,
      );
      const hit =
        explicitHit ??
        (yield* resolveManagedCacheTierEffect(options, deps, timeoutMs)) ??
        (yield* probeFallbackCandidatesEffect(
          seam,
          options?.signal,
          deps,
          verify,
          timeoutMs,
        ));
      if (!hit) {
        return yield* Effect.fail(makeBrowserNotFoundError());
      }
      yield* Effect.logDebug("Resolved browser executable").pipe(
        Effect.annotateLogs({
          source: hit.source,
          path: hit.executablePath,
        }),
      );
      return hit;
    }),
  ).pipe(Effect.withSpan(formatSpanName("browser", "resolve")));

function toBrowserStatusFailure(err: unknown): BrowserStatus {
  if (
    Schema.is(BrowserNotFoundError)(err) ||
    Schema.is(InvalidBrowserPathError)(err)
  ) {
    return {
      found: false,
      code: err.code,
      error: err.message,
    };
  }
  return {
    found: false,
    error: err instanceof Error ? err.message : String(err),
  };
}

/**
 * Evaluates the browser resolution waterfall as a non-failing Effect returning {@link BrowserStatus}.
 */
export const getBrowserStatusEffect = (
  options?: ResolveBrowserOptions,
  deps?: WaterfallDependencies,
): Effect.Effect<
  BrowserStatus,
  never,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  resolveBrowserPathEffect(options, deps).pipe(
    Effect.map((res): BrowserStatus => ({
      found: true,
      path: res.executablePath,
      version: res.version,
      source: res.source,
    })),
    Effect.catch((err: unknown) => Effect.succeed(toBrowserStatusFailure(err))),
  );

/**
 * Resolves a verified Chromium-compatible browser executable using a 3-tier waterfall:
 *
 * - **Tier 1 (Explicit Override)**: `--chrome-path` option, `DEVTOOLS_CHROME_PATH`, or `CHROME_PATH`.
 *   Halts immediately with {@link InvalidBrowserPathError} if the specified path is invalid.
 * - **Tier 2 (Automatic Discovery)**:
 *   1. Managed cache (`~/.devtools/browsers`)
 *   2. System Google Chrome / Chromium installations
 *   3. Alternative Chromium browsers (Microsoft Edge, Brave)
 *   4. Test runner caches (Playwright, Puppeteer)
 * - **Tier 3 (Terminal Remediation)**: Throws {@link BrowserNotFoundError} with installation guidance.
 *
 * @param options - Optional explicit path, cache directory, timeout, and environment seam overrides.
 * @param deps - Optional dependency injection seam for unit testing.
 * @returns Verified {@link BrowserResolution} containing executable path, version, and source tier.
 * @throws {@link InvalidBrowserPathError} When an explicit Tier 1 path is empty, missing, or fails verification.
 * @throws {@link BrowserNotFoundError} When no runnable Chromium browser is found across any tier.
 * @throws {@link BrowserAbortedError} When `options.signal` is aborted.
 */
export async function resolveBrowserPath(
  options?: ResolveBrowserOptions,
  deps?: WaterfallDependencies,
): Promise<BrowserResolution> {
  return runAbortableBrowserEffect(
    "resolution",
    resolveBrowserPathEffect(options, deps),
    options?.signal,
    options?.env,
  );
}

/**
 * Evaluates the browser resolution waterfall and returns a non-throwing {@link BrowserStatus} union.
 *
 * @param options - Optional explicit path, cache directory, timeout, and environment seam overrides.
 * @param deps - Optional dependency injection seam for unit testing.
 * @returns Discriminated {@link BrowserStatus} object (`{ found: true, ... }` or `{ found: false, code, error }`).
 */
export async function getBrowserStatus(
  options?: ResolveBrowserOptions,
  deps?: WaterfallDependencies,
): Promise<BrowserStatus> {
  try {
    return await runAbortableBrowserEffect(
      "resolution",
      getBrowserStatusEffect(options, deps),
      options?.signal,
      options?.env,
    );
  } catch (err: unknown) {
    if (Schema.is(BrowserAbortedError)(err)) {
      return {
        found: false,
        code: err.code,
        error: err.message,
      };
    }
    return toBrowserStatusFailure(err);
  }
}
