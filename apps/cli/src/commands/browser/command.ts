import type {
  BrowserStatus,
  getBrowserStatus as GetBrowserStatusFn,
  installBrowser as InstallBrowserFn,
} from "@devtools/browser";
import type { EnvMap } from "@devtools/core";
import type { OutputPort } from "@devtools/core/node";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { createStreamColors } from "../../shared/terminal";

const encodePrettyJson = Schema.encodeUnknownResult(
  Schema.fromJsonString(Schema.Unknown, { space: 2 }),
);

function createBrowserIoPorts(deps: {
  output?: OutputPort | undefined;
  writeStderr?: ((chunk: string) => void) | undefined;
}) {
  const output = deps.output;
  return {
    log: output
      ? (msg: string) => {
          output.writeStdout(msg);
        }
      : () => {},
    error: output
      ? (msg: string) => {
          output.writeStderr(msg);
        }
      : () => {},
    writeStderr:
      deps.writeStderr ??
      (output
        ? (chunk: string) => {
            output.writeStderr(chunk);
          }
        : () => {}),
  };
}

/**
 * CLI flag options for `devtools browser status`.
 */
export interface BrowserStatusOptions {
  /** Emit machine-readable JSON output instead of human-formatted text. */
  json?: boolean | undefined;
  /** Explicit browser executable path to verify (`--chrome-path`). */
  chromePath?: string | undefined;
  /** Custom managed browser cache directory (`--path`). */
  path?: string | undefined;
  /** Optional environment variable map seam for hermetic testing. */
  env?: EnvMap | undefined;
  /** Optional cancellation signal forwarded to browser discovery. */
  signal?: AbortSignal | undefined;
}

/**
 * CLI flag options for `devtools browser install`.
 */
export interface BrowserInstallOptions {
  /** Custom target directory to download and unpack the browser into (`--path`). */
  path?: string | undefined;
  /** Optional environment variable map seam for hermetic testing. */
  env?: EnvMap | undefined;
  /** Optional cancellation signal forwarded to browser installation. */
  signal?: AbortSignal | undefined;
}

/**
 * Executes the `devtools browser status` command, returning exit code `0` if found or `1` if unresolved.
 */
export async function runBrowserStatusCommand(
  options: BrowserStatusOptions = {},
  deps: {
    getBrowserStatus?: typeof GetBrowserStatusFn | undefined;
    output?: OutputPort | undefined;
    isStderrTTY?: boolean | undefined;
    isStdoutTTY?: boolean | undefined;
    isTTY?: boolean | undefined;
  } = {},
): Promise<number> {
  const { log, error } = createBrowserIoPorts(deps);

  const doStatus =
    deps.getBrowserStatus ??
    (await import("@devtools/browser")).getBrowserStatus;
  const status: BrowserStatus = await doStatus({
    chromePath: options.chromePath,
    cacheDir: options.path,
    env: options.env,
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (options.signal?.aborted === true) {
    return 130;
  }

  const { pcStderr, pcStdout } = createStreamColors(options.env, deps);

  if (options.json === true) {
    const encoded = encodePrettyJson(status);
    log(Result.isSuccess(encoded) ? encoded.success : "{}");
    return status.found ? 0 : 1;
  }

  if (status.found) {
    log(pcStdout.green("Chromium-compatible browser found:"));
    log(`  ${pcStdout.bold("Path:")}    ${status.path}`);
    log(`  ${pcStdout.bold("Version:")} ${status.version}`);
    log(`  ${pcStdout.bold("Source:")}  ${status.source}`);
    return 0;
  }

  error(pcStderr.red(status.error));
  return 1;
}

function createDownloadProgressReporter(
  isTTY: boolean,
  writeStderr: (chunk: string) => void,
): (downloadedBytes: number, totalBytes: number) => void {
  let lastPercent = -1;
  return (downloadedBytes: number, totalBytes: number) => {
    if (!isTTY || totalBytes <= 0) {
      return;
    }
    const percent = Math.floor((downloadedBytes / totalBytes) * 100);
    if (percent !== lastPercent) {
      lastPercent = percent;
      writeStderr(`\rDownloading chrome-headless-shell: ${percent}%`);
    }
  };
}

/**
 * Executes the `devtools browser install` command, provisioning `chrome-headless-shell@stable`
 * into the managed browser cache and reporting progress to `stderr`.
 */
export async function runBrowserInstallCommand(
  options: BrowserInstallOptions = {},
  deps: {
    installBrowser?: typeof InstallBrowserFn | undefined;
    output?: OutputPort | undefined;
    isTTY?: boolean | undefined;
    isStderrTTY?: boolean | undefined;
    isStdoutTTY?: boolean | undefined;
    writeStderr?: ((chunk: string) => void) | undefined;
  } = {},
): Promise<number> {
  const { log, error, writeStderr } = createBrowserIoPorts(deps);
  const { pcStderr, pcStdout, isStderrTTY } = createStreamColors(
    options.env,
    deps,
  );
  const doInstall =
    deps.installBrowser ?? (await import("@devtools/browser")).installBrowser;

  error(
    pcStderr.cyan(
      "Installing Chrome for Testing (chrome-headless-shell@stable)...",
    ),
  );

  try {
    const installed = await doInstall({
      cacheDir: options.path,
      env: options.env,
      ...(options.signal ? { signal: options.signal } : {}),
      onProgress: createDownloadProgressReporter(isStderrTTY, writeStderr),
    });

    if (isStderrTTY) {
      writeStderr("\n");
    }

    log(
      pcStdout.green(
        `Successfully installed ${installed.browser}@${installed.buildId} at:\n  ${installed.executablePath}`,
      ),
    );
    return 0;
  } catch (err: unknown) {
    if (isStderrTTY) {
      writeStderr("\n");
    }
    const message = err instanceof Error ? err.message : String(err);
    error(pcStderr.red(`Failed to install browser: ${message}`));
    return options.signal?.aborted === true ? 130 : 1;
  }
}
