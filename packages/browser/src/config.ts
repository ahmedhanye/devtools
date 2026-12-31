import type { EnvMap } from "@devtools/core";
import {
  createEnvConfigProvider,
  getHostHomeDir,
  getHostPlatform,
} from "@devtools/core/node";
import { BunPath } from "@effect/platform-bun";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

function getDefaultPathService(): Path.Path {
  return Effect.runSync(
    Effect.map(Path.Path, (service) => service).pipe(
      Effect.provide(BunPath.layer),
    ),
  );
}

/**
 * Dependency injection seam for browser environment, OS platform, and working directory lookups.
 *
 * @remarks
 * Centralizes all external environment reads in `@devtools/browser` so unit tests
 * can simulate Linux, macOS, and Windows environments without mutating `process.env`.
 */
export interface BrowserConfigSeam {
  /** Isolated environment variable dictionary (defaults to `{}`; never reads `process.env`). */
  env?: EnvMap | undefined;
  /** Callback returning the simulated OS platform (for example, `"linux"`, `"darwin"`, `"win32"`). */
  platform?: (() => string) | undefined;
  /** Callback returning the simulated current working directory. */
  cwd?: (() => string) | undefined;
}

/**
 * Flexible options wrapper accepted by browser probe utilities to supply a {@link BrowserConfigSeam}.
 */
export interface BrowserSeamOptions {
  /** Explicit {@link BrowserConfigSeam} instance. */
  seam?: BrowserConfigSeam | undefined;
  /** Shorthand environment variable dictionary. */
  env?: EnvMap | undefined;
  /** Shorthand OS platform string or provider function. */
  platform?: string | (() => string) | undefined;
  /** Shorthand working directory provider function. */
  cwd?: (() => string) | undefined;
}

/**
 * Converts a platform value or function into a normalized provider callback.
 */
function toPlatformProvider(
  rawPlat: string | (() => string) | undefined,
): (() => string) | undefined {
  if (typeof rawPlat === "function") {
    return rawPlat;
  }
  if (rawPlat !== undefined && rawPlat.length > 0) {
    return () => rawPlat;
  }
  return undefined;
}

/**
 * Extracts the environment dictionary from a flexible seam input object.
 */
function extractSeamEnv(
  input: BrowserSeamOptions | BrowserConfigSeam | EnvMap,
): EnvMap | undefined {
  const hasSeamProps = "env" in input || "platform" in input || "cwd" in input;
  if (!hasSeamProps) {
    const normalized: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(input)) {
      if (typeof value === "string") {
        normalized[key] = value;
      }
    }
    return normalized;
  }
  return typeof input.env === "object" ? input.env : undefined;
}

/**
 * Normalizes flexible seam inputs (options object, {@link BrowserConfigSeam}, or plain {@link EnvMap})
 * into a canonical {@link BrowserConfigSeam}.
 *
 * @param input - Optional seam options, seam instance, or raw environment map.
 * @param platformOverride - Optional explicit platform string taking precedence over `input.platform`.
 * @returns Normalized {@link BrowserConfigSeam} or `undefined` when no overrides are present.
 */
export function resolveSeam(
  input?: BrowserSeamOptions | BrowserConfigSeam | EnvMap,
  platformOverride?: string,
): BrowserConfigSeam | undefined {
  if (!input || typeof input !== "object") {
    return platformOverride !== undefined && platformOverride.length > 0
      ? { platform: () => platformOverride }
      : undefined;
  }
  if ("seam" in input && typeof input.seam === "object") {
    return input.seam;
  }

  const rawPlat =
    platformOverride ??
    ("platform" in input && typeof input.platform !== "undefined"
      ? input.platform
      : undefined);
  const env = extractSeamEnv(input);
  const platProvider = toPlatformProvider(rawPlat);
  const cwd =
    "cwd" in input && typeof input.cwd === "function" ? input.cwd : undefined;

  return {
    ...(env !== undefined ? { env } : {}),
    ...(platProvider !== undefined ? { platform: platProvider } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
  };
}

/**
 * Resolves the active environment variable map, defaulting to `{}` when unset.
 *
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns Active environment dictionary.
 */
export function resolveEnv(seam?: BrowserConfigSeam): EnvMap {
  return seam?.env ?? {};
}

function readRawEnvVar(key: string, env: EnvMap): string | undefined {
  const provider = createEnvConfigProvider(env);
  return Effect.runSync(
    Config.option(Config.String(key)).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.provideService(ConfigProvider.ConfigProvider, provider),
      Effect.orDie,
    ),
  );
}

/**
 * Reads and trims a single environment variable through `ConfigProvider.fromEnvRecord`
 * with `preserveEmptyStrings: true`, returning `undefined` when unset or blank.
 */
function resolveTrimmedEnvVar(
  key: string,
  seam?: BrowserConfigSeam,
): string | undefined {
  const val = readRawEnvVar(key, resolveEnv(seam))?.trim();
  return val !== undefined && val.length > 0 ? val : undefined;
}

/**
 * Resolves the active operating system platform identifier.
 *
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns OS platform string (such as `"linux"`, `"darwin"`, or `"win32"`).
 */
export function resolvePlatform(seam?: BrowserConfigSeam): string {
  return seam?.platform ? seam.platform() : getHostPlatform();
}

/**
 * Resolves the working directory for relative path resolution, honoring `INIT_CWD` when set.
 *
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns Absolute working directory path.
 */
export function resolveCwd(seam?: BrowserConfigSeam): string {
  const initCwd = resolveTrimmedEnvVar("INIT_CWD", seam);
  if (initCwd !== undefined && initCwd.length > 0) {
    return initCwd;
  }
  return seam?.cwd ? seam.cwd() : process.cwd();
}

/**
 * Resolves the managed browser cache directory (`~/.devtools/browsers` or `DEVTOOLS_BROWSERS_DIR`).
 *
 * @param explicitDir - Optional explicit directory override passed by the caller.
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns Resolved directory path for managed browser installations.
 */
export function resolveManagedCacheDir(
  explicitDir?: string,
  seam?: BrowserConfigSeam,
): string {
  const trimmed =
    typeof explicitDir === "string" ? explicitDir.trim() : undefined;
  if (trimmed !== undefined && trimmed.length > 0) {
    return trimmed;
  }
  const envDir = resolveTrimmedEnvVar("DEVTOOLS_BROWSERS_DIR", seam);
  if (envDir !== undefined && envDir.length > 0) {
    return envDir;
  }
  return getDefaultPathService().join(
    getHostHomeDir(),
    ".devtools",
    "browsers",
  );
}

/**
 * Resolves an explicit browser executable path override from environment variables
 * in order of precedence: `DEVTOOLS_CHROME_PATH`, then `CHROME_PATH`.
 *
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns Trimmed executable path override, or `undefined` if neither variable is set.
 */
export function resolveChromePathOverride(
  seam?: BrowserConfigSeam,
): string | undefined {
  return (
    resolveTrimmedEnvVar("DEVTOOLS_CHROME_PATH", seam) ??
    resolveTrimmedEnvVar("CHROME_PATH", seam)
  );
}

/**
 * Resolves Windows `ProgramFiles` and `ProgramFiles(x86)` directory locations with standard defaults.
 *
 * @remarks
 * Preserves literal empty strings (`""`) via `preserveEmptyStrings: true` so only
 * unset variables fall back to the standard Windows paths.
 *
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns Object containing `programFiles` and `programFilesX86` base paths.
 */
export function resolveWindowsProgramFiles(seam?: BrowserConfigSeam): {
  programFiles: string;
  programFilesX86: string;
} {
  const env = resolveEnv(seam);
  const provider = createEnvConfigProvider(env);
  return Effect.runSync(
    Config.all({
      programFiles: Config.option(Config.String("PROGRAMFILES")).pipe(
        Config.map(Option.getOrElse(() => "C:\\Program Files")),
      ),
      programFilesX86: Config.option(Config.String("PROGRAMFILES(X86)")).pipe(
        Config.map(Option.getOrElse(() => "C:\\Program Files (x86)")),
      ),
    }).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, provider),
      Effect.orDie,
    ),
  );
}

/**
 * Resolves the `PLAYWRIGHT_BROWSERS_PATH` override if configured in the environment.
 *
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns Trimmed `PLAYWRIGHT_BROWSERS_PATH` value, or `undefined` when unset.
 */
export function resolvePlaywrightCustomPath(
  seam?: BrowserConfigSeam,
): string | undefined {
  return resolveTrimmedEnvVar("PLAYWRIGHT_BROWSERS_PATH", seam);
}

/**
 * Resolves the `LOCALAPPDATA` directory path for Windows environments.
 *
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns Trimmed `LOCALAPPDATA` value, or `undefined` when unset.
 */
export function resolveLocalAppData(
  seam?: BrowserConfigSeam,
): string | undefined {
  return resolveTrimmedEnvVar("LOCALAPPDATA", seam);
}

/**
 * Resolves the `XDG_CACHE_HOME` directory path for Unix/Linux environments.
 *
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns Trimmed `XDG_CACHE_HOME` value, or `undefined` when unset.
 */
export function resolveXdgCacheHome(
  seam?: BrowserConfigSeam,
): string | undefined {
  return resolveTrimmedEnvVar("XDG_CACHE_HOME", seam);
}

/**
 * Resolves the Puppeteer browser cache directory, honoring `PUPPETEER_CACHE_DIR` when set.
 *
 * @param home - User home directory path used for the default `<home>/.cache/puppeteer` fallback.
 * @param seam - Optional {@link BrowserConfigSeam}.
 * @returns Resolved Puppeteer cache directory path.
 */
export function resolvePuppeteerCacheDir(
  home: string,
  seam?: BrowserConfigSeam,
): string {
  return (
    resolveTrimmedEnvVar("PUPPETEER_CACHE_DIR", seam) ??
    getDefaultPathService().join(home, ".cache", "puppeteer")
  );
}

/**
 * Configuration seam options for resolving Chromium sandbox behavior.
 */
export interface ResolveChromeSandboxOptions {
  /** Explicit override to disable or keep sandbox. */
  disableSandbox?: boolean | undefined;
  /** Explicit environment variable map (defaults to `{}`; never reads `process.env`). */
  env?: EnvMap | undefined;
  /** Custom user ID retriever for unit testing (defaults to `process.getuid`). */
  getuid?: (() => number | undefined) | undefined;
}

/**
 * Determines whether Chromium `--no-sandbox` flag should be applied.
 *
 * @remarks
 * In root environments (`uid 0`), continuous integration environments (`CI=true`),
 * or when `CHROME_NO_SANDBOX=1` is configured, `--no-sandbox` is required for Chromium
 * to launch without SUID or unprivileged user namespace sandbox failures.
 * In desktop non-root sessions, sandboxing remains enabled by default.
 *
 * @param options - Explicit override, environment map, and user ID seam.
 * @returns True if `--no-sandbox` should be passed to Chromium.
 */
export function resolveChromeSandboxDisabled(
  options: ResolveChromeSandboxOptions = {},
): boolean {
  if (typeof options.disableSandbox === "boolean") {
    return options.disableSandbox;
  }
  const env = options.env ?? {};
  const chromeNoSandbox = readRawEnvVar("CHROME_NO_SANDBOX", env);
  const ci = readRawEnvVar("CI", env);
  if (
    chromeNoSandbox === "1" ||
    chromeNoSandbox === "true" ||
    ci === "true" ||
    ci === "1"
  ) {
    return true;
  }
  const getuid = options.getuid ?? process.getuid;
  return getuid?.() === 0;
}
