import { createRequire } from "node:module";
import { homedir } from "node:os";
import { BunServices } from "@effect/platform-bun";
import type { EnvMap } from "@devtools/core";
import {
  createObservabilityLayerFromEnv,
  formatSpanName,
} from "@devtools/core/node";
import { getInstalledBrowsers } from "@puppeteer/browsers";
import * as chromeLauncher from "chrome-launcher";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  resolveCwd,
  resolveEnv,
  resolveLocalAppData,
  resolveManagedCacheDir,
  resolvePlatform,
  resolvePlaywrightCustomPath,
  resolvePuppeteerCacheDir,
  resolveSeam,
  resolveWindowsProgramFiles,
  resolveXdgCacheHome,
  type BrowserConfigSeam,
  type BrowserSeamOptions,
} from "./config";
import type { InstalledBrowser } from "./types";

/**
 * Outcome of probing a candidate browser executable via `--version` (or PowerShell version metadata on Windows).
 */
export interface VerificationResult {
  /** Whether the file exists, has executable permissions, and exited with code `0` within the timeout. */
  valid: boolean;
  /** First line of version output when `valid` is `true`. */
  version?: string | undefined;
}

/**
 * Options for {@link verifyBrowserExecutableEffect}.
 */
export interface VerifyBrowserOptions {
  /** Maximum execution duration in milliseconds before killing the probe process. Defaults to `3000`. */
  readonly timeoutMs?: number | undefined;
  /** Optional OS platform override passed to {@link buildVersionCommand}. */
  readonly platformName?: string | undefined;
}

/**
 * Unverified candidate browser path paired with its discovery source tier.
 */
export interface CandidateBrowser<TSource extends string = string> {
  /** Absolute filesystem path to the candidate binary. */
  path: string;
  /** Discovery source identifier (`"edge"`, `"brave"`, `"playwright"`, `"puppeteer"`, etc.). */
  source: TSource;
}

const PLAYWRIGHT_RELATIVE_BINARY_PATHS: ReadonlyArray<readonly string[]> = [
  ["chrome-linux", "chrome"],
  ["chrome-linux", "headless_shell"],
  ["chrome-linux64", "chrome"],
  ["chrome-headless-shell-linux64", "chrome-headless-shell"],
  ["chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"],
  [
    "chrome-mac",
    "Google Chrome for Testing.app",
    "Contents",
    "MacOS",
    "Google Chrome for Testing",
  ],
  ["chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"],
  [
    "chrome-mac-arm64",
    "Google Chrome for Testing.app",
    "Contents",
    "MacOS",
    "Google Chrome for Testing",
  ],
  ["chrome-headless-shell-mac", "chrome-headless-shell"],
  ["chrome-headless-shell-mac-arm64", "chrome-headless-shell"],
  ["chrome-win", "chrome.exe"],
  ["chrome-win64", "chrome.exe"],
  ["chrome-headless-shell-win64", "chrome-headless-shell.exe"],
];

const fsExistsSafe = (
  filePath: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.exists(filePath);
  }).pipe(Effect.catch(() => Effect.succeed(false)));

/**
 * Checks whether a filesystem path is a regular file with any execute permission bit set.
 *
 * @remarks
 * `effect/FileSystem.access` lacks an `X_OK` option, so this inspects POSIX mode bits
 * (`0o111`) from `FileSystem.stat`, backed by the subsequent `--version` subprocess probe.
 */
const isExecutableEffect = (
  filePath: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(filePath);
    return info.type === "File" && (info.mode & 0o111) !== 0;
  }).pipe(Effect.catch(() => Effect.succeed(false)));

/**
 * Builds the command vector used to query a candidate browser's version string.
 *
 * @param executablePath - Filesystem path to the candidate browser binary.
 * @param platformName - Optional OS platform override (`"linux"`, `"darwin"`, `"win32"`). Defaults to `resolvePlatform()`.
 * @returns Command array vector for execution.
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

/**
 * Verifies that a browser binary exists, is executable, and responds to a version probe within `timeoutMs`.
 *
 * @param executablePath - Filesystem path to the candidate browser binary.
 * @param timeoutMs - Maximum execution duration in milliseconds before killing the probe process. Defaults to `3000`.
 * @param signal - Optional cancellation signal aborting the probe subprocess.
 * @param platformName - Optional OS platform override passed to {@link buildVersionCommand}.
 * @returns {@link VerificationResult} indicating validity and the parsed version string.
 */
export async function verifyBrowserExecutable(
  executablePath: string,
  timeoutMs = 3000,
  signal?: AbortSignal,
  platformName?: string,
  env?: EnvMap,
): Promise<VerificationResult> {
  if (signal?.aborted) {
    return { valid: false };
  }
  const exit = await Effect.runPromiseExit(
    verifyBrowserExecutableEffect(executablePath, {
      timeoutMs,
      platformName,
    }).pipe(
      Effect.provide(BunServices.layer),
      Effect.provide(createObservabilityLayerFromEnv(env)),
    ),
    signal ? { signal } : undefined,
  );
  if (Exit.isSuccess(exit) && !signal?.aborted) {
    return exit.value;
  }
  return { valid: false };
}

/**
 * Accepted configuration seam inputs for {@link getManagedCacheDir} and {@link probeManagedCache}.
 */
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

/**
 * Returns the managed browser cache directory path (`~/.devtools/browsers` or `DEVTOOLS_BROWSERS_DIR`).
 *
 * @param envOrSeam - Optional environment map or {@link BrowserConfigSeam} override.
 * @returns Absolute path to the managed browser cache directory.
 */
export function getManagedCacheDir(envOrSeam?: ManagedCacheDirOptions): string {
  const seam = resolveSeam(extractManagedSeam(envOrSeam));
  return resolveManagedCacheDir(undefined, seam);
}

function runWithBunServices<A>(
  effect: Effect.Effect<A, never, BunServices.BunServices>,
  env?: EnvMap,
): Promise<A> {
  return Effect.runPromise(
    effect.pipe(
      Effect.provide(BunServices.layer),
      Effect.provide(createObservabilityLayerFromEnv(env)),
    ),
  );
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
        if (check.valid && check.version) {
          return { path: browser.executablePath, version: check.version };
        }
      }
    }
    return null;
  });

/**
 * Probes the DevTools managed browser cache for a verified Chromium-compatible binary using Effect services.
 */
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

    const installed = yield* Effect.tryPromise(() =>
      getInstalled({ cacheDir: targetDir }),
    );
    return yield* findFirstValidInstalled(
      installed,
      timeoutMs,
      resolvePlatform(seam),
    );
  }).pipe(
    Effect.catch(() => Effect.succeed(null)),
    Effect.withSpan(formatSpanName("browser", "probe_managed_cache")),
  );

/**
 * Probes the DevTools managed browser cache for a verified Chromium-compatible binary.
 *
 * @param cacheDir - Optional custom managed cache directory override.
 * @param envOrSeam - Optional environment map or {@link BrowserConfigSeam}.
 * @param timeoutMs - Optional verification timeout in milliseconds per candidate.
 * @param signal - Optional cancellation signal aborting candidate verification.
 * @returns Object containing `path` and `version` of the first runnable cached browser, or `null` if none is found.
 */
export async function probeManagedCache(
  cacheDir?: string,
  envOrSeam?: ManagedCacheDirOptions,
  timeoutMs?: number,
  signal?: AbortSignal,
): Promise<{ path: string; version: string } | null> {
  if (signal?.aborted) {
    return null;
  }
  const exit = await Effect.runPromiseExit(
    probeManagedCacheEffect(cacheDir, envOrSeam, timeoutMs).pipe(
      Effect.provide(BunServices.layer),
      Effect.provide(
        createObservabilityLayerFromEnv(
          resolveSeam(extractManagedSeam(envOrSeam))?.env,
        ),
      ),
    ),
    signal ? { signal } : undefined,
  );
  return Exit.isSuccess(exit) && !signal?.aborted ? exit.value : null;
}

/**
 * Discovers standard system-level Google Chrome and Chromium installations via `chrome-launcher`.
 */
export const probeSystemInstallationsEffect = (
  getInstallationsSeam?: () => string[],
): Effect.Effect<string[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const launcherFn =
      getInstallationsSeam ??
      (() => chromeLauncher.Launcher.getInstallations());
    const installations = yield* Effect.try(launcherFn);
    const existing: string[] = [];
    for (const candidate of new Set(installations)) {
      if (yield* fsExistsSafe(candidate)) {
        existing.push(candidate);
      }
    }
    return existing;
  }).pipe(
    Effect.catch(() => Effect.succeed([] as string[])),
    Effect.withSpan(formatSpanName("browser", "probe_system")),
  );

/**
 * Discovers standard system-level Google Chrome and Chromium installations via `chrome-launcher`.
 *
 * @param getInstallationsSeam - Optional injected installation lookup seam for unit testing.
 * @returns Deduplicated array of existing filesystem paths to system Chrome/Chromium binaries.
 */
export async function probeSystemInstallations(
  getInstallationsSeam?: () => string[],
): Promise<string[]> {
  return runWithBunServices(
    probeSystemInstallationsEffect(getInstallationsSeam),
  );
}

/**
 * Accepted configuration seam inputs for {@link probeAlternativeBrowsers}.
 */
export type ProbeAlternativeBrowsersOptions = BrowserSeamOptions | EnvMap;

/**
 * Probes standard OS installation paths for Chromium-based alternative browsers (Microsoft Edge and Brave).
 */
export const probeAlternativeBrowsersEffect = (
  optionsOrEnv?: ProbeAlternativeBrowsersOptions,
  platformOverride?: string,
): Effect.Effect<
  Array<CandidateBrowser<"edge" | "brave">>,
  never,
  FileSystem.FileSystem | Path.Path
> => {
  const seam = resolveSeam(optionsOrEnv, platformOverride);
  const osType = resolvePlatform(seam);
  return Effect.gen(function* () {
    const path = yield* Path.Path;
    const rawCandidates: Array<CandidateBrowser<"edge" | "brave">> = [];

    if (osType === "linux") {
      rawCandidates.push(
        { path: "/usr/bin/microsoft-edge", source: "edge" },
        { path: "/usr/bin/microsoft-edge-stable", source: "edge" },
        { path: "/usr/bin/microsoft-edge-dev", source: "edge" },
        { path: "/usr/bin/msedge", source: "edge" },
        { path: "/usr/bin/brave-browser", source: "brave" },
        { path: "/usr/bin/brave", source: "brave" },
        { path: "/snap/bin/brave", source: "brave" },
      );
    } else if (osType === "darwin") {
      rawCandidates.push(
        {
          path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          source: "edge",
        },
        {
          path: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
          source: "brave",
        },
      );
    } else if (osType === "win32") {
      const { programFiles, programFilesX86 } =
        resolveWindowsProgramFiles(seam);
      rawCandidates.push(
        {
          path: path.join(
            programFilesX86,
            "Microsoft",
            "Edge",
            "Application",
            "msedge.exe",
          ),
          source: "edge",
        },
        {
          path: path.join(
            programFiles,
            "Microsoft",
            "Edge",
            "Application",
            "msedge.exe",
          ),
          source: "edge",
        },
        {
          path: path.join(
            programFiles,
            "BraveSoftware",
            "Brave-Browser",
            "Application",
            "brave.exe",
          ),
          source: "brave",
        },
      );
    }

    const found: Array<CandidateBrowser<"edge" | "brave">> = [];
    for (const item of rawCandidates) {
      if (yield* isExecutableEffect(item.path)) {
        found.push(item);
      }
    }
    return found;
  }).pipe(
    Effect.withSpan(formatSpanName("browser", "probe_alternatives"), {
      attributes: { "browser.platform": osType },
    }),
  );
};

/**
 * Probes standard OS installation paths for Chromium-based alternative browsers (Microsoft Edge and Brave).
 *
 * @param optionsOrEnv - Optional environment or seam configuration.
 * @param platformOverride - Optional OS platform override (`"linux"`, `"darwin"`, `"win32"`).
 * @returns Array of executable {@link CandidateBrowser} entries tagged with `"edge"` or `"brave"`.
 */
export async function probeAlternativeBrowsers(
  optionsOrEnv?: ProbeAlternativeBrowsersOptions,
  platformOverride?: string,
): Promise<Array<CandidateBrowser<"edge" | "brave">>> {
  return runWithBunServices(
    probeAlternativeBrowsersEffect(optionsOrEnv, platformOverride),
    resolveSeam(optionsOrEnv, platformOverride)?.env,
  );
}

/**
 * Resolves the Playwright browser cache base directory across platforms and environment overrides.
 */
function getPlaywrightCacheBase(
  path: Path.Path,
  home: string,
  osType: string,
  seam?: BrowserConfigSeam,
): string {
  const browsersPath = resolvePlaywrightCustomPath(seam);

  if (browsersPath !== undefined && browsersPath.length > 0) {
    const cwd = resolveCwd(seam);
    if (browsersPath === "0") {
      try {
        const req = createRequire(path.join(cwd, "noop.js"));
        const pkgJson = req.resolve("playwright-core/package.json");
        return path.join(path.dirname(pkgJson), ".local-browsers");
      } catch {
        return path.join(
          cwd,
          "node_modules",
          "playwright-core",
          ".local-browsers",
        );
      }
    }
    return path.resolve(cwd, browsersPath);
  }

  if (osType === "darwin") {
    return path.join(home, "Library", "Caches", "ms-playwright");
  }
  if (osType === "win32") {
    const localAppData = resolveLocalAppData(seam);
    return localAppData
      ? path.join(localAppData, "ms-playwright")
      : path.join(home, "AppData", "Local", "ms-playwright");
  }

  const xdgCache = resolveXdgCacheHome(seam);
  return xdgCache
    ? path.join(xdgCache, "ms-playwright")
    : path.join(home, ".cache", "ms-playwright");
}

/**
 * Scans a Playwright cache directory for executable Chromium and headless shell binaries.
 */
const scanPlaywrightCacheDirEffect = (
  playwrightBase: string,
): Effect.Effect<
  Array<CandidateBrowser<"playwright">>,
  never,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    if (!(yield* fsExistsSafe(playwrightBase))) {
      return [];
    }
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* fs.readDirectory(playwrightBase);
    const found: Array<CandidateBrowser<"playwright">> = [];

    for (const entry of entries) {
      if (
        !entry.startsWith("chromium-") &&
        !entry.startsWith("chromium_headless_shell-")
      ) {
        continue;
      }
      for (const relSegments of PLAYWRIGHT_RELATIVE_BINARY_PATHS) {
        const candidate = path.join(playwrightBase, entry, ...relSegments);
        if (yield* isExecutableEffect(candidate)) {
          found.push({ path: candidate, source: "playwright" });
        }
      }
    }
    return found;
  }).pipe(
    Effect.catch(() =>
      Effect.succeed([] as Array<CandidateBrowser<"playwright">>),
    ),
  );

/**
 * Scans a Puppeteer cache directory for executable browser binaries.
 */
const scanPuppeteerCacheDirEffect = (
  puppeteerBase: string,
): Effect.Effect<
  Array<CandidateBrowser<"puppeteer">>,
  never,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    if (!(yield* fsExistsSafe(puppeteerBase))) {
      return [];
    }
    const installed = yield* Effect.tryPromise(() =>
      getInstalledBrowsers({ cacheDir: puppeteerBase }),
    );
    const found: Array<CandidateBrowser<"puppeteer">> = [];
    for (const browser of installed) {
      if (
        browser.executablePath &&
        (yield* isExecutableEffect(browser.executablePath))
      ) {
        found.push({ path: browser.executablePath, source: "puppeteer" });
      }
    }
    return found;
  }).pipe(
    Effect.catch(() =>
      Effect.succeed([] as Array<CandidateBrowser<"puppeteer">>),
    ),
  );

/**
 * Accepted configuration seam inputs for {@link probeToolCaches}.
 */
export type ProbeToolCachesOptions =
  | BrowserSeamOptions
  | BrowserConfigSeam
  | EnvMap;

/**
 * Probes local Playwright and Puppeteer browser cache directories for existing Chromium binaries.
 */
export const probeToolCachesEffect = (
  home?: string,
  envOrSeam?: ProbeToolCachesOptions,
): Effect.Effect<
  Array<CandidateBrowser<"playwright" | "puppeteer">>,
  never,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const seam = resolveSeam(envOrSeam);
    const resolvedHome = home ?? resolveEnv(seam).HOME ?? homedir();
    const osType = resolvePlatform(seam);
    const playwrightBase = getPlaywrightCacheBase(
      path,
      resolvedHome,
      osType,
      seam,
    );
    const puppeteerBase = resolvePuppeteerCacheDir(resolvedHome, seam);

    const playwrightFound = yield* scanPlaywrightCacheDirEffect(playwrightBase);
    const puppeteerFound = yield* scanPuppeteerCacheDirEffect(puppeteerBase);

    return [...playwrightFound, ...puppeteerFound];
  }).pipe(Effect.withSpan(formatSpanName("browser", "probe_tool_caches")));

/**
 * Probes local Playwright and Puppeteer browser cache directories for existing Chromium binaries.
 *
 * @param home - User home directory path used to locate default tool caches. Defaults to `HOME` from the seam, then `os.homedir()`.
 * @param envOrSeam - Optional environment map or {@link BrowserConfigSeam} override.
 * @returns Array of executable {@link CandidateBrowser} entries tagged with `"playwright"` or `"puppeteer"`.
 */
export async function probeToolCaches(
  home?: string,
  envOrSeam?: ProbeToolCachesOptions,
): Promise<Array<CandidateBrowser<"playwright" | "puppeteer">>> {
  return runWithBunServices(
    probeToolCachesEffect(home, envOrSeam),
    resolveSeam(envOrSeam)?.env,
  );
}
