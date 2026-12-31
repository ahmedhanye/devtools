import type { EnvMap } from "@devtools/core";
import { formatSpanName } from "@devtools/core/node";
import { launch, Launcher } from "chrome-launcher";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type { ChildProcessSpawner } from "effect/process";
import type * as Scope from "effect/Scope";

import { resolveChromeSandboxDisabled } from "./config";
import {
  type BrowserAbortedError,
  makeBrowserAbortedError,
  runAbortableBrowserEffect,
  toBrowserOperationError,
  withAbortSignal,
} from "./errors";
import type {
  BrowserResolution,
  BrowserSource,
  ResolveBrowserOptions,
} from "./types";
import {
  resolveBrowserPathEffect,
  type BrowserResolveError,
} from "./waterfall";

/**
 * Minimal handle returned by an underlying Chrome launcher implementation.
 */
export interface LaunchedChromeHandle {
  /** Bound DevTools Protocol debugging port. */
  readonly port: number;
  /** Terminates the launched browser process and cleans up temporary user data directories. */
  kill: () => Promise<void> | void;
}

/**
 * Options forwarded to `chrome-launcher` when starting an isolated browser session.
 */
export interface LaunchChromeOptions {
  /** Absolute filesystem path to the Chromium executable. */
  chromePath: string;
  /** Command-line flags supplied to Chromium. */
  chromeFlags: string[];
  /** Requested debugging port (`0` selects an ephemeral port). */
  port: number;
  /** Launcher logging verbosity level. */
  logLevel: "silent";
  /** Whether `chrome-launcher` installs process-level `SIGINT` handlers. */
  handleSIGINT?: boolean | undefined;
  /** Whether `chrome-launcher` skips prepending duplicate default flags. */
  ignoreDefaultFlags?: boolean | undefined;
}

/**
 * Active Chromium process session managed by `@devtools/browser`.
 */
export interface BrowserSession {
  /** Bound DevTools Protocol debugging port. */
  readonly port: number;
  /** Absolute filesystem path to the running browser binary. */
  readonly executablePath: string;
  /** Reported browser version string. */
  readonly version: string;
  /** Discovery tier that supplied the browser binary. */
  readonly source: BrowserSource;
  /** Detaches abort listeners and terminates the Chromium process cleanly. */
  kill(): Promise<void>;
  /** Disposes this session automatically when used with `await using`. */
  [Symbol.asyncDispose](): Promise<void>;
}

/**
 * Configuration options for launching a headless Chromium session via {@link launchBrowserSession}.
 */
export interface LaunchBrowserSessionOptions {
  /** Pre-resolved browser metadata to skip redundant discovery across multi-run batches. */
  browser?: BrowserResolution | undefined;
  /** Explicit Chromium executable override (`--chrome-path`). */
  chromePath?: string | undefined;
  /** Custom managed browser cache directory overriding `~/.devtools/browsers`. */
  cacheDir?: string | undefined;
  /** Explicit override to force `--no-sandbox` (`true`) or keep sandboxing enabled (`false`). */
  disableSandbox?: boolean | undefined;
  /** Additional Chromium CLI flags appended after standard headless defaults. */
  additionalFlags?: readonly string[] | undefined;
  /** Isolated environment variable map overriding `process.env`. */
  env?: EnvMap | undefined;
  /** Optional cancellation signal aborting browser resolution, launch, and active sessions. */
  signal?: AbortSignal | undefined;
}

/**
 * Injectable dependency seams for testing {@link launchBrowserSession} without launching Chrome.
 */
export interface BrowserSessionDependencies {
  /** Overrides browser discovery when `options.browser` is not pre-resolved. */
  resolveBrowser?:
    | ((options?: ResolveBrowserOptions) => Promise<BrowserResolution>)
    | undefined;
  /** Overrides `chrome-launcher` process creation. */
  launchChrome?:
    | ((options: LaunchChromeOptions) => Promise<LaunchedChromeHandle>)
    | undefined;
  /** Overrides `Launcher.defaultFlags()`. */
  defaultFlags?: (() => string[]) | undefined;
  /** Overrides `process.getuid` when evaluating sandbox policy. */
  getuid?: (() => number | undefined) | undefined;
}

function checkLaunchSignal(
  signal: AbortSignal | undefined,
): Effect.Effect<void, BrowserAbortedError> {
  return signal?.aborted === true
    ? Effect.fail(makeBrowserAbortedError("launch", signal.reason))
    : Effect.void;
}

function buildChromeFlags(
  options: LaunchBrowserSessionOptions,
  deps: BrowserSessionDependencies,
): string[] {
  const disableSandbox = resolveChromeSandboxDisabled({
    disableSandbox: options.disableSandbox,
    env: options.env,
    getuid: deps.getuid,
  });
  const getDefaultFlags = deps.defaultFlags ?? (() => Launcher.defaultFlags());
  return [
    ...getDefaultFlags(),
    "--headless=new",
    ...(disableSandbox ? ["--no-sandbox"] : []),
    "--disable-gpu",
    "--disable-dev-shm-usage",
    ...(options.additionalFlags ?? []),
  ];
}

function resolveBrowserForLaunch(
  options: LaunchBrowserSessionOptions,
  deps: BrowserSessionDependencies,
): Effect.Effect<
  BrowserResolution,
  BrowserResolveError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
  const resolveOpts: ResolveBrowserOptions = {
    chromePath: options.chromePath,
    cacheDir: options.cacheDir,
    env: options.env,
    ...(options.signal ? { signal: options.signal } : {}),
  };
  const customResolve = deps.resolveBrowser;
  return customResolve
    ? Effect.tryPromise({
        try: () => customResolve(resolveOpts),
        catch: toBrowserOperationError,
      })
    : resolveBrowserPathEffect(resolveOpts);
}

function createBrowserSessionHandle(
  launchedChrome: LaunchedChromeHandle,
  browser: BrowserResolution,
  signal: AbortSignal | undefined,
): BrowserSession {
  const onAbort = (): void => {
    try {
      void Promise.resolve(launchedChrome.kill()).catch(() => {});
    } catch {
      // Final session kill() retries process termination
    }
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const kill = async (): Promise<void> => {
    signal?.removeEventListener("abort", onAbort);
    await launchedChrome.kill();
  };

  return {
    port: launchedChrome.port,
    executablePath: browser.executablePath,
    version: browser.version,
    source: browser.source,
    kill,
    async [Symbol.asyncDispose]() {
      await kill();
    },
  };
}

function resolveForLaunchEffect(
  options: LaunchBrowserSessionOptions,
  deps: BrowserSessionDependencies,
): Effect.Effect<
  BrowserResolution,
  BrowserResolveError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
  return Effect.gen(function* () {
    yield* checkLaunchSignal(options.signal);
    if (options.browser) {
      return options.browser;
    }
    const browser = yield* withAbortSignal(
      "launch",
      options.signal,
      resolveBrowserForLaunch(options, deps),
    );
    yield* checkLaunchSignal(options.signal);
    return browser;
  });
}

function acquireLaunchedSessionEffect(
  browser: BrowserResolution,
  options: LaunchBrowserSessionOptions,
  deps: BrowserSessionDependencies,
): Effect.Effect<BrowserSession, BrowserResolveError> {
  return Effect.gen(function* () {
    const launchChrome = deps.launchChrome ?? launch;
    const chromeFlags = buildChromeFlags(options, deps);

    const launchedChrome = yield* Effect.tryPromise({
      try: () =>
        launchChrome({
          chromePath: browser.executablePath,
          chromeFlags,
          port: 0,
          logLevel: "silent",
          handleSIGINT: false,
          ignoreDefaultFlags: true,
        }),
      catch: toBrowserOperationError,
    }).pipe(
      Effect.tap((handle) =>
        options.signal?.aborted === true
          ? Effect.tryPromise({
              try: () => Promise.resolve(handle.kill()),
              catch: toBrowserOperationError,
            }).pipe(Effect.catch(() => Effect.void))
          : Effect.void,
      ),
    );

    yield* checkLaunchSignal(options.signal);
    return createBrowserSessionHandle(launchedChrome, browser, options.signal);
  });
}

const releaseBrowserSession = (session: BrowserSession): Effect.Effect<void> =>
  Effect.tryPromise({
    try: () => session.kill(),
    catch: toBrowserOperationError,
  }).pipe(Effect.orDie);

function acquireBrowserSessionEffect(
  options: LaunchBrowserSessionOptions = {},
  deps: BrowserSessionDependencies = {},
): Effect.Effect<
  BrowserSession,
  BrowserResolveError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
  return Effect.gen(function* () {
    const browser = yield* resolveForLaunchEffect(options, deps);
    return yield* Effect.uninterruptible(
      acquireLaunchedSessionEffect(browser, options, deps),
    );
  }).pipe(Effect.withSpan(formatSpanName("browser", "launch")));
}

/**
 * Resolves (unless pre-resolved) and launches a scope-managed headless Chromium session
 * whose `Scope` finalizer detaches abort listeners and terminates the browser process.
 */
export const launchBrowserSessionEffect = (
  options: LaunchBrowserSessionOptions = {},
  deps: BrowserSessionDependencies = {},
): Effect.Effect<
  BrowserSession,
  BrowserResolveError,
  | Scope.Scope
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const browser = yield* resolveForLaunchEffect(options, deps);
    return yield* Effect.acquireRelease(
      acquireLaunchedSessionEffect(browser, options, deps),
      releaseBrowserSession,
    );
  }).pipe(Effect.withSpan(formatSpanName("browser", "launch")));

/**
 * Resolves (unless pre-resolved) and launches an isolated headless Chromium session
 * on an ephemeral port (`port: 0`) with `ignoreDefaultFlags: true`, `handleSIGINT: false`,
 * sandbox policy enforcement, and `AbortSignal` teardown.
 *
 * @param options - Optional pre-resolved browser metadata, sandbox override, flags, env, and abort signal.
 * @param deps - Optional dependency injection seams for hermetic unit testing.
 * @returns Active {@link BrowserSession} handle.
 * @throws {@link BrowserAbortedError} When `options.signal` is aborted.
 * @throws {Error} When browser discovery or launch fails.
 */
export async function launchBrowserSession(
  options: LaunchBrowserSessionOptions = {},
  deps: BrowserSessionDependencies = {},
): Promise<BrowserSession> {
  return runAbortableBrowserEffect(
    "launch",
    acquireBrowserSessionEffect(options, deps),
    options.signal,
    options.env,
  );
}
