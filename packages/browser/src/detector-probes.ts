import { createRequire } from "node:module";

import type { EnvMap } from "@devtools/core";
import {
  createObservabilityLayerFromEnv,
  formatSpanName,
  getHostHomeDir,
} from "@devtools/core/node";
import { BunServices } from "@effect/platform-bun";
import { getInstalledBrowsers } from "@puppeteer/browsers";
import * as chromeLauncher from "chrome-launcher";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import {
  resolveCwd,
  resolveEnv,
  resolveLocalAppData,
  resolvePlatform,
  resolvePlaywrightCustomPath,
  resolvePuppeteerCacheDir,
  resolveSeam,
  resolveWindowsProgramFiles,
  resolveXdgCacheHome,
  type BrowserConfigSeam,
  type BrowserSeamOptions,
} from "./config";
import { toBrowserOperationError } from "./errors";

/**
 * Unverified candidate browser path paired with its discovery source tier.
 */
export interface CandidateBrowser<TSource extends string = string> {
  path: string;
  source: TSource;
}

export type ProbeAlternativeBrowsersOptions = BrowserSeamOptions | EnvMap;
export type ProbeToolCachesOptions =
  | BrowserSeamOptions
  | BrowserConfigSeam
  | EnvMap;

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

export const fsExistsSafe = (
  filePath: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.exists(filePath);
  }).pipe(Effect.catch(() => Effect.succeed(false)));

/**
 * Checks whether a filesystem path is a regular file with any execute permission bit set.
 */
export const isExecutableEffect = (
  filePath: string,
): Effect.Effect<boolean, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(filePath);
    return info.type === "File" && (info.mode & 0o111) !== 0;
  }).pipe(Effect.catch(() => Effect.succeed(false)));

function runWithBunServices<A>(
  effect: Effect.Effect<A, never, BunServices.BunServices>,
  env?: EnvMap,
): Promise<A> {
  return Effect.runPromise(
    effect.pipe(
      Effect.provide(
        Layer.mergeAll(BunServices.layer, createObservabilityLayerFromEnv(env)),
      ),
    ),
  );
}

export const probeSystemInstallationsEffect = (
  getInstallationsSeam?: () => string[],
): Effect.Effect<string[], never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const launcherFn =
      getInstallationsSeam ??
      (() => chromeLauncher.Launcher.getInstallations());
    const installations = yield* Effect.try({
      try: launcherFn,
      catch: toBrowserOperationError,
    });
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

export async function probeSystemInstallations(
  getInstallationsSeam?: () => string[],
): Promise<string[]> {
  return runWithBunServices(
    probeSystemInstallationsEffect(getInstallationsSeam),
  );
}

function getAlternativeCandidates(
  osType: string,
  path: Path.Path,
  seam?: BrowserConfigSeam,
): Array<CandidateBrowser<"edge" | "brave">> {
  if (osType === "linux") {
    return [
      { path: "/usr/bin/microsoft-edge", source: "edge" },
      { path: "/usr/bin/microsoft-edge-stable", source: "edge" },
      { path: "/usr/bin/microsoft-edge-dev", source: "edge" },
      { path: "/usr/bin/msedge", source: "edge" },
      { path: "/usr/bin/brave-browser", source: "brave" },
      { path: "/usr/bin/brave", source: "brave" },
      { path: "/snap/bin/brave", source: "brave" },
    ];
  }
  if (osType === "darwin") {
    return [
      {
        path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        source: "edge",
      },
      {
        path: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        source: "brave",
      },
    ];
  }
  if (osType === "win32") {
    const { programFiles, programFilesX86 } = resolveWindowsProgramFiles(seam);
    return [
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
    ];
  }
  return [];
}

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
    const rawCandidates = getAlternativeCandidates(osType, path, seam);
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

export async function probeAlternativeBrowsers(
  optionsOrEnv?: ProbeAlternativeBrowsersOptions,
  platformOverride?: string,
): Promise<Array<CandidateBrowser<"edge" | "brave">>> {
  return runWithBunServices(
    probeAlternativeBrowsersEffect(optionsOrEnv, platformOverride),
    resolveSeam(optionsOrEnv, platformOverride)?.env,
  );
}

function resolveLocalPlaywrightBrowsers(path: Path.Path, cwd: string): string {
  try {
    const req = createRequire(path.join(cwd, "noop.js"));
    const pkgJson = req.resolve("playwright-core/package.json");
    return path.join(path.dirname(pkgJson), ".local-browsers");
  } catch {
    return path.join(cwd, "node_modules", "playwright-core", ".local-browsers");
  }
}

function joinCacheDir(
  path: Path.Path,
  override: string | undefined,
  fallbackSegments: readonly string[],
): string {
  const base =
    override !== undefined && override.length > 0
      ? override
      : path.join(...fallbackSegments);
  return path.join(base, "ms-playwright");
}

function getPlaywrightCacheBase(
  path: Path.Path,
  home: string,
  osType: string,
  seam?: BrowserConfigSeam,
): string {
  const browsersPath = resolvePlaywrightCustomPath(seam);
  if (browsersPath !== undefined && browsersPath.length > 0) {
    const cwd = resolveCwd(seam);
    return browsersPath === "0"
      ? resolveLocalPlaywrightBrowsers(path, cwd)
      : path.resolve(cwd, browsersPath);
  }
  if (osType === "darwin") {
    return path.join(home, "Library", "Caches", "ms-playwright");
  }
  if (osType === "win32") {
    return joinCacheDir(path, resolveLocalAppData(seam), [
      home,
      "AppData",
      "Local",
    ]);
  }
  return joinCacheDir(path, resolveXdgCacheHome(seam), [home, ".cache"]);
}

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
    const installed = yield* Effect.tryPromise({
      try: () => getInstalledBrowsers({ cacheDir: puppeteerBase }),
      catch: toBrowserOperationError,
    });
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
    const resolvedHome = home ?? resolveEnv(seam).HOME ?? getHostHomeDir();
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

export async function probeToolCaches(
  home?: string,
  envOrSeam?: ProbeToolCachesOptions,
): Promise<Array<CandidateBrowser<"playwright" | "puppeteer">>> {
  return runWithBunServices(
    probeToolCachesEffect(home, envOrSeam),
    resolveSeam(envOrSeam)?.env,
  );
}
