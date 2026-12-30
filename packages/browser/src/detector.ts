import type { EnvMap } from "@devtools/core";
import {
  createObservabilityLayerFromEnv,
  formatSpanName,
} from "@devtools/core/node";
import { BunServices } from "@effect/platform-bun";
import { getInstalledBrowsers } from "@puppeteer/browsers";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Stream from "effect/Stream";

import {
  resolveManagedCacheDir,
  resolvePlatform,
  resolveSeam,
  type BrowserConfigSeam,
  type BrowserSeamOptions,
} from "./config";
import {
  fsExistsSafe,
  isExecutableEffect,
  probeAlternativeBrowsers,
  probeAlternativeBrowsersEffect,
  probeSystemInstallations,
  probeSystemInstallationsEffect,
  probeToolCaches,
  probeToolCachesEffect,
  type CandidateBrowser,
  type ProbeAlternativeBrowsersOptions,
} from "./detector-probes";
import { toBrowserOperationError } from "./errors";
import type { InstalledBrowser } from "./types";

export {
  probeAlternativeBrowsers,
  probeAlternativeBrowsersEffect,
  probeSystemInstallations,
  probeSystemInstallationsEffect,
  probeToolCaches,
  probeToolCachesEffect,
  type CandidateBrowser,
  type ProbeAlternativeBrowsersOptions,
};

/**
 * Outcome of probing a candidate browser executable via `--version` (or PowerShell version metadata on Windows).
 */
export interface VerificationResult {
  valid: boolean;
  version?: string | undefined;
}

/**
 * Options for {@link verifyBrowserExecutableEffect}.
 */
export interface VerifyBrowserOptions {
  readonly timeoutMs?: number | undefined;
  readonly platformName?: string | undefined;
}

/**
 * Builds the command vector used to query a candidate browser's version string.
 */
export function buildVersionCommand(
  executablePath: string,
  platformName: string = resolvePlatform(),
): [string, ...string[]] {
  const isWin = platformName === "win32";
  const lowerPath = executablePath.toLowerCase();
  const isWindowsGuiBinary =
    isWin && lowerPath.endsWith(".exe") && !lowerPath.includes("headless");

  if (isWindowsGuiBinary) {
    const escapedPath = executablePath.replace(/'/g, "''");
    return [
      "powershell",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-Item -LiteralPath '${escapedPath}').VersionInfo.ProductVersion`,
    ];
  }
  return [executablePath, "--version"];
}

/**
 * Verifies a browser binary via `FileSystem.stat` mode bits and a scoped,
 * timeout-bounded `ChildProcessSpawner` version probe.
 */
export const verifyBrowserExecutableEffect = (
  executablePath: string,
  options: VerifyBrowserOptions = {},
): Effect.Effect<
  VerificationResult,
  never,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> => {
  const timeoutMs = options.timeoutMs ?? 3000;
  return Effect.gen(function* () {
    const executable = yield* isExecutableEffect(executablePath);
    if (!executable) {
      return { valid: false };
    }

    const [cmd, ...args] = buildVersionCommand(
      executablePath,
      options.platformName ?? resolvePlatform(),
    );

    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const probe = Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make(cmd, args, {
            stdout: "pipe",
            stderr: "ignore",
            forceKillAfter: "100 millis",
          }),
        );
        const [code, stdout] = yield* Effect.all(
          [
            handle.exitCode,
            handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
          ],
          { concurrency: "unbounded" },
        );
        const trimmed = stdout.trim();
        if (code === 0 && trimmed.length > 0) {
          return {
            valid: true,
            version: trimmed.split("\n")[0]?.trim() ?? "",
          };
        }
        return { valid: false };
      }),
    );

    return yield* probe.pipe(Effect.timeout(timeoutMs));
  }).pipe(
    Effect.catch(() => Effect.succeed({ valid: false })),
    Effect.withSpan(formatSpanName("browser", "verify"), {
      attributes: { "browser.timeout_ms": timeoutMs },
    }),
  );
};

function isSignalAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

export async function verifyBrowserExecutable(
  executablePath: string,
  timeoutMs = 3000,
  signal?: AbortSignal,
  platformName?: string,
  env?: EnvMap,
): Promise<VerificationResult> {
  if (isSignalAborted(signal)) {
    return { valid: false };
  }
  const exit = await Effect.runPromiseExit(
    verifyBrowserExecutableEffect(executablePath, {
      timeoutMs,
      platformName,
    }).pipe(
      Effect.provide(
        Layer.mergeAll(BunServices.layer, createObservabilityLayerFromEnv(env)),
      ),
    ),
    signal ? { signal } : undefined,
  );
  if (Exit.isSuccess(exit) && !isSignalAborted(signal)) {
    return exit.value;
  }
  return { valid: false };
}

export type ManagedCacheDirOptions =
  | (BrowserSeamOptions & {
      getInstalledBrowsers?:
        | ((opts: { cacheDir: string }) => Promise<InstalledBrowser[]>)
        | undefined;
    })
  | (BrowserConfigSeam & {
      getInstalledBrowsers?:
        | ((opts: { cacheDir: string }) => Promise<InstalledBrowser[]>)
        | undefined;
    })
  | EnvMap;

function extractManagedSeam(
  envOrSeam?: ManagedCacheDirOptions,
): BrowserSeamOptions | BrowserConfigSeam | EnvMap | undefined {
  if (!envOrSeam || typeof envOrSeam !== "object") {
    return undefined;
  }
  if ("getInstalledBrowsers" in envOrSeam) {
    const { getInstalledBrowsers: _, ...rest } = envOrSeam;
    return Object.keys(rest).length > 0 ? rest : undefined;
  }
  return envOrSeam;
}

export function getManagedCacheDir(envOrSeam?: ManagedCacheDirOptions): string {
  const seam = resolveSeam(extractManagedSeam(envOrSeam));
  return resolveManagedCacheDir(undefined, seam);
}

const findFirstValidInstalled = (
  installed: ReadonlyArray<InstalledBrowser>,
  timeoutMs: number | undefined,
  platformName: string,
): Effect.Effect<
  { path: string; version: string } | null,
  never,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    for (const browser of installed) {
      if (
        browser.executablePath &&
        (yield* fsExistsSafe(browser.executablePath))
      ) {
        const check = yield* verifyBrowserExecutableEffect(
          browser.executablePath,
          { timeoutMs, platformName },
        );
        if (
          check.valid &&
          check.version !== undefined &&
          check.version.length > 0
        ) {
          return { path: browser.executablePath, version: check.version };
        }
      }
    }
    return null;
  });

export const probeManagedCacheEffect = (
  cacheDir?: string,
  envOrSeam?: ManagedCacheDirOptions,
  timeoutMs?: number,
): Effect.Effect<
  { path: string; version: string } | null,
  never,
  FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const seam = resolveSeam(extractManagedSeam(envOrSeam));
    const targetDir = resolveManagedCacheDir(cacheDir, seam);
    if (!(yield* fsExistsSafe(targetDir))) {
      return null;
    }

    const customLookup =
      envOrSeam &&
      typeof envOrSeam === "object" &&
      "getInstalledBrowsers" in envOrSeam &&
      typeof envOrSeam.getInstalledBrowsers === "function"
        ? envOrSeam.getInstalledBrowsers
        : undefined;
    const getInstalled = customLookup ?? getInstalledBrowsers;

    const installed = yield* Effect.tryPromise({
      try: () => getInstalled({ cacheDir: targetDir }),
      catch: toBrowserOperationError,
    });
    return yield* findFirstValidInstalled(
      installed,
      timeoutMs,
      resolvePlatform(seam),
    );
  }).pipe(
    Effect.catch(() => Effect.succeed(null)),
    Effect.withSpan(formatSpanName("browser", "probe_managed_cache")),
  );

export async function probeManagedCache(
  cacheDir?: string,
  envOrSeam?: ManagedCacheDirOptions,
  timeoutMs?: number,
  signal?: AbortSignal,
): Promise<{ path: string; version: string } | null> {
  if (signal?.aborted === true) {
    return null;
  }
  const exit = await Effect.runPromiseExit(
    probeManagedCacheEffect(cacheDir, envOrSeam, timeoutMs).pipe(
      Effect.provide(
        Layer.mergeAll(
          BunServices.layer,
          createObservabilityLayerFromEnv(
            resolveSeam(extractManagedSeam(envOrSeam))?.env,
          ),
        ),
      ),
    ),
    signal ? { signal } : undefined,
  );
  return Exit.isSuccess(exit) && !isSignalAborted(signal) ? exit.value : null;
}
