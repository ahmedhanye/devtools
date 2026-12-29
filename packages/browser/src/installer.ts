import { formatSpanName } from "@devtools/core/node";
import {
  Browser,
  detectBrowserPlatform,
  install as defaultInstall,
  resolveBuildId as defaultResolveBuildId,
  type InstallOptions,
} from "@puppeteer/browsers";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { resolveManagedCacheDir } from "./config";
import {
  BrowserAbortedError,
  UnsupportedBrowserPlatformError,
  runAbortableBrowserEffect,
} from "./errors";
import type { InstallBrowserOptions, InstalledBrowser } from "./types";

/**
 * Alias for {@link InstalledBrowser} representing the return payload of `@puppeteer/browsers` installation.
 */
export type InstallResult = InstalledBrowser;

/**
 * Injectable dependency seam for {@link installBrowser} and {@link installBrowserEffect}
 * allowing unit tests to mock network build resolution and archive downloads.
 */
export interface BrowserInstallerDependencies {
  /** Overrides `@puppeteer/browsers` `resolveBuildId` network lookup. */
  resolveBuildId?:
    | ((
        browser: Browser,
        platform: ReturnType<typeof detectBrowserPlatform>,
        tag: string,
      ) => Promise<string>)
    | undefined;
  /** Overrides `@puppeteer/browsers` `install` archive download and extraction. */
  install?:
    | ((options: InstallOptions & { unpack?: true }) => Promise<InstallResult>)
    | undefined;
}

function toInstallError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

function checkInstallSignal(
  signal: AbortSignal | undefined,
): Effect.Effect<void, BrowserAbortedError> {
  return signal?.aborted
    ? Effect.fail(new BrowserAbortedError("installation", signal.reason))
    : Effect.void;
}

function buildArchiveInstallOptions(
  buildId: string,
  cacheDir: string,
  onProgress: InstallBrowserOptions["onProgress"],
): InstallOptions & { unpack: true } {
  return {
    browser: Browser.CHROMEHEADLESSSHELL,
    buildId,
    cacheDir,
    unpack: true,
    ...(onProgress
      ? {
          downloadProgressCallback: (
            downloadedBytes: number,
            totalBytes: number,
          ) => {
            onProgress(downloadedBytes, totalBytes);
          },
        }
      : {}),
  };
}

function ensureCacheDirEffect(
  options: InstallBrowserOptions | undefined,
): Effect.Effect<string, Error, FileSystem.FileSystem> {
  const cacheDir =
    options?.cacheDir ??
    resolveManagedCacheDir(undefined, { env: options?.env });
  return Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs
      .makeDirectory(cacheDir, { recursive: true })
      .pipe(Effect.mapError(toInstallError), Effect.as(cacheDir)),
  );
}

/**
 * Downloads and unpacks the `stable` build of `chrome-headless-shell` into the managed DevTools browser cache
 * using Effect `FileSystem` and structured interruption.
 */
export const installBrowserEffect = (
  options?: InstallBrowserOptions,
  deps?: BrowserInstallerDependencies,
): Effect.Effect<
  InstalledBrowser,
  BrowserAbortedError | UnsupportedBrowserPlatformError | Error,
  FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    yield* checkInstallSignal(options?.signal);
    const cacheDir = yield* ensureCacheDirEffect(options);

    const resolveBuild = deps?.resolveBuildId ?? defaultResolveBuildId;
    const runInstall = deps?.install ?? defaultInstall;

    const platform = detectBrowserPlatform();
    if (!platform) {
      return yield* Effect.fail(new UnsupportedBrowserPlatformError());
    }

    const buildId = yield* Effect.tryPromise({
      try: () => resolveBuild(Browser.CHROMEHEADLESSSHELL, platform, "stable"),
      catch: toInstallError,
    });

    yield* checkInstallSignal(options?.signal);

    const installed = yield* Effect.tryPromise({
      try: () =>
        runInstall(
          buildArchiveInstallOptions(buildId, cacheDir, options?.onProgress),
        ),
      catch: toInstallError,
    });

    yield* checkInstallSignal(options?.signal);

    return {
      executablePath: installed.executablePath,
      buildId: installed.buildId,
      browser: installed.browser,
    };
  }).pipe(Effect.withSpan(formatSpanName("browser", "install")));

/**
 * Downloads and unpacks the `stable` build of `chrome-headless-shell` into the managed DevTools browser cache.
 *
 * @param options - Optional cache directory override, cancellation signal, and download progress callback.
 * @param deps - Optional dependency injection seam for testing without network I/O.
 * @returns Metadata describing the installed browser executable, build ID, and browser type.
 * @throws {@link BrowserAbortedError} If aborted via `options.signal`.
 * @throws {@link UnsupportedBrowserPlatformError} If the current OS/architecture platform is unsupported.
 * @throws {@link Error} If cache creation or archive download fails.
 */
export async function installBrowser(
  options?: InstallBrowserOptions,
  deps?: BrowserInstallerDependencies,
): Promise<InstalledBrowser> {
  return runAbortableBrowserEffect(
    "installation",
    installBrowserEffect(options, deps),
    options?.signal,
  );
}
