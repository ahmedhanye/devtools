import type { EnvMap } from "@devtools/core";
import type { OutputPort } from "@devtools/core/node";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Terminal from "effect/Terminal";

import type { DaemonInstance, StartDaemonOptions } from "../../daemon";
import { createStreamColors } from "../../shared/terminal";
import { findNextAvailablePort, isPortAvailable } from "./port";

/**
 * CLI flag options for the `devtools web` command.
 */
export interface WebCommandOptions {
  /** TCP port number to bind (`--port`). */
  port?: number | undefined;
  /** Loopback or network hostname to bind (`--host`). */
  host?: string | undefined;
  /** Custom pre-rendered static asset directory (`--static-dir`). */
  staticDir?: string | undefined;
  /** Optional environment variable map seam for hermetic in-process testing. */
  env?: EnvMap | undefined;
}

/**
 * Prompt port injected by `apps/cli/src/app/` (backed by `effect/cli` `Prompt.Confirm`).
 */
export type ConfirmPort = (opts: {
  message: string;
  default?: boolean | undefined;
}) => Promise<boolean>;

/**
 * Dependency injection seam for running and testing {@link runWebCommand}.
 */
export interface WebCommandDeps {
  /** Override interactive TTY check (defaults to `false` so prompts never run in non-TTY contexts). */
  isInteractive?: (() => boolean) | undefined;
  /** Injected interactive confirmation prompt port. */
  confirm?: ConfirmPort | undefined;
  /** Override next available port discovery. */
  findNextAvailablePort?:
    | ((
        startPort: number,
        hostname?: string,
        maxAttempts?: number,
      ) => Promise<number | null> | number | null)
    | undefined;
  /** Override stdout/stderr output port. */
  output?: OutputPort | undefined;
  /** Optional TTY flags forwarded from `Stdio`. */
  isStderrTTY?: boolean | undefined;
  isStdoutTTY?: boolean | undefined;
  /** Override daemon starter seam for hermetic shutdown testing. */
  startDaemon?:
    | ((
        options?: StartDaemonOptions,
      ) => DaemonInstance | Promise<DaemonInstance>)
    | undefined;
  /** Optional accessor returning a preflight-opened `DatabaseService` to borrow. */
  getDb?: (() => StartDaemonOptions["db"]) | undefined;
  /** Optional callback disposing a borrowed composition-root `DatabaseService` on daemon teardown. */
  disposeDb?: (() => Promise<void> | void) | undefined;
  /** Callback invoked right after the daemon starts listening and takes ownership of DB disposal. */
  onDaemonStarted?: ((instance: DaemonInstance) => void) | undefined;
  /** Optional cancellation signal forwarded from the CLI composition root. */
  signal?: AbortSignal | undefined;
}

/**
 * Result returned by {@link runWebCommand}.
 */
export interface WebCommandOutcome {
  readonly exitCode: number;
  readonly instance?: DaemonInstance | undefined;
}

function isPromptCancellation(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted === true) {
    return true;
  }
  if (Terminal.isQuitError(error)) {
    return true;
  }
  return error instanceof Error && error.name === "ExitPromptError";
}

async function promptPortChange(
  targetPort: number,
  nextPort: number,
  output: OutputPort,
  deps: WebCommandDeps,
  pcStderr: ReturnType<typeof createStreamColors>["pcStderr"],
): Promise<{ port: number | null; exitCode?: number }> {
  if (!deps.confirm) {
    output.writeStderr(
      pcStderr.red(
        `Port ${targetPort} is already in use. Use --port <port> or set PORT=<port> to specify a different port.`,
      ),
    );
    return { port: null, exitCode: 1 };
  }
  try {
    const accepted = await deps.confirm({
      message: `Port ${targetPort} is in use. Would you like to use available port ${nextPort} instead?`,
      default: true,
    });
    if (!accepted) {
      output.writeStderr(pcStderr.yellow("Aborted server start."));
      return { port: null, exitCode: 1 };
    }
    return { port: nextPort };
  } catch (error) {
    if (isPromptCancellation(error, deps.signal)) {
      return { port: null, exitCode: 130 };
    }
    output.writeStderr(
      pcStderr.red(
        `Error: Interactive port conflict prompt failed: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return { port: null, exitCode: 1 };
  }
}

async function resolvePortConflict(
  targetPort: number,
  targetHost: string,
  output: OutputPort,
  deps: WebCommandDeps,
  pcStderr: ReturnType<typeof createStreamColors>["pcStderr"],
): Promise<{ port: number | null; exitCode?: number }> {
  const interactive = deps.isInteractive?.() ?? false;
  if (!interactive) {
    output.writeStderr(
      pcStderr.red(
        `Port ${targetPort} is already in use. Use --port <port> or set PORT=<port> to specify a different port.`,
      ),
    );
    return { port: null, exitCode: 1 };
  }

  const findNext = deps.findNextAvailablePort ?? findNextAvailablePort;
  const nextPort = await findNext(targetPort, targetHost);
  if (nextPort === null || nextPort === 0) {
    output.writeStderr(
      pcStderr.red(
        `Port ${targetPort} is in use and no available port was found in range.`,
      ),
    );
    return { port: null, exitCode: 1 };
  }

  return promptPortChange(targetPort, nextPort, output, deps, pcStderr);
}

async function disposeBorrowedDb(deps: WebCommandDeps): Promise<void> {
  if (deps.disposeDb) {
    await deps.disposeDb();
  }
}

/**
 * Executes the `devtools web` command, resolving port availability and starting the unified
 * loopback daemon inside a sequential Effect `Scope`.
 *
 * The caller (`apps/cli/src/app/`) owns signal waiting, `Scope` lifetime, and process exit codes.
 */
async function resolveWebTargetPort(
  targetPort: number,
  targetHost: string,
  output: OutputPort,
  deps: WebCommandDeps,
  pcStderr: ReturnType<typeof createStreamColors>["pcStderr"],
): Promise<{ port: number | null; exitCode?: number }> {
  if (targetPort === 0 || (await isPortAvailable(targetPort, targetHost))) {
    return { port: targetPort };
  }
  return resolvePortConflict(targetPort, targetHost, output, deps, pcStderr);
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function logDaemonReady(
  instance: DaemonInstance,
  output: OutputPort,
  pcStdout: ReturnType<typeof createStreamColors>["pcStdout"],
): void {
  output.writeStdout(
    pcStdout.green(
      `DevTools daemon listening on http://${instance.hostname}:${instance.port}`,
    ),
  );
  output.writeStdout(
    pcStdout.dim(`Serving static assets from ${instance.staticDir}`),
  );
  output.writeStdout(
    pcStdout.dim(
      `API health available at http://${instance.hostname}:${instance.port}/api/health`,
    ),
  );
}

export async function runWebCommand(
  options: WebCommandOptions = {},
  deps: WebCommandDeps = {},
): Promise<WebCommandOutcome> {
  const output: OutputPort = deps.output ?? {
    writeStdout: () => {},
    writeStderr: () => {},
  };
  const { pcStderr, pcStdout } = createStreamColors(options.env, {
    isStderrTTY: deps.isStderrTTY,
    isStdoutTTY: deps.isStdoutTTY,
  });

  const { resolveDaemonConfig, startDaemon } = await import("../../daemon");
  let config: ReturnType<typeof resolveDaemonConfig>;
  try {
    config = resolveDaemonConfig(options);
  } catch (err: unknown) {
    await disposeBorrowedDb(deps);
    output.writeStderr(pcStderr.red(formatErrorMessage(err)));
    return { exitCode: 1 };
  }

  const resolved = await resolveWebTargetPort(
    config.port,
    config.host,
    output,
    deps,
    pcStderr,
  );
  if (resolved.port === null) {
    await disposeBorrowedDb(deps);
    return { exitCode: resolved.exitCode ?? 1 };
  }

  const scope = await Effect.runPromise(Scope.make("sequential"));
  let closePromise: Promise<void> | undefined;
  const closeScope = (
    exit: Exit.Exit<void, unknown> = Exit.void,
  ): Promise<void> => {
    closePromise ??= Effect.runPromise(Scope.close(scope, exit));
    return closePromise;
  };

  const borrowedDb = deps.getDb?.();
  if (borrowedDb && deps.disposeDb) {
    const disposeDb = deps.disposeDb;
    // Register DB disposal before daemon stop so LIFO tears down HTTP and API first.
    await Effect.runPromise(
      Scope.addFinalizer(
        scope,
        Effect.promise(async () => {
          await disposeDb();
        }),
      ),
    );
  }
  const doStartDaemon = deps.startDaemon ?? startDaemon;

  let instance: DaemonInstance;
  try {
    instance = await doStartDaemon({
      ...options,
      ...(borrowedDb ? { db: borrowedDb } : {}),
      port: resolved.port,
      host: config.host,
      staticDir: config.staticDir,
      signal: deps.signal,
    });
  } catch (err: unknown) {
    await closeScope(Exit.fail(err)).catch(() => {});
    output.writeStderr(pcStderr.red(formatErrorMessage(err)));
    return { exitCode: 1 };
  }

  await Effect.runPromise(
    Scope.addFinalizer(
      scope,
      Effect.promise(async () => {
        await instance.stop();
      }),
    ),
  );

  logDaemonReady(instance, output, pcStdout);

  const managedInstance: DaemonInstance = {
    ...instance,
    stop: () => closeScope(Exit.void),
  };
  deps.onDaemonStarted?.(managedInstance);

  return { exitCode: 0, instance: managedInstance };
}
