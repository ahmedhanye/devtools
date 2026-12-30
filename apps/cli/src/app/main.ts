import type { EnvMap } from "@devtools/core";
import {
  attachHostSignals,
  type ExitPort,
  type HostSignal,
  type OutputPort,
  type SignalSourcePort,
} from "@devtools/core/node";
import { BunServices } from "@effect/platform-bun";
import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Stdio from "effect/Stdio";
import { getColors, isStreamTTY } from "../shared/terminal";
import {
  buildConsoleLayer,
  createLazyLighthouseStoreEffect,
  isHandledCliError,
  runEffectCliTree,
  type CliAdapterOptions,
  type CliExecutionState,
  type CliRuntimeServices,
} from "./program";

export type { CliRuntimeServices };

/**
 * Host options for {@link runCli} and {@link runCliEffect}.
 */
export interface RunCliOptions extends CliAdapterOptions {
  readonly signals?: SignalSourcePort | undefined;
}

function defaultExit(code: number): void {
  process.exit(code);
}

function waitForAbort(signal: AbortSignal): Effect.Effect<void> {
  if (signal.aborted) {
    return Effect.void;
  }
  return Effect.callback<void>((resume) => {
    const onAbort = () => resume(Effect.void);
    signal.addEventListener("abort", onAbort, { once: true });
    return Effect.sync(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function isZeroErrorShowHelp(squashed: unknown): boolean {
  return (
    typeof squashed === "object" &&
    squashed !== null &&
    "_tag" in squashed &&
    squashed._tag === "ShowHelp" &&
    "errors" in squashed &&
    Array.isArray(squashed.errors) &&
    squashed.errors.length === 0
  );
}

function signalExitCode(signal: HostSignal | undefined): number | undefined {
  if (signal === undefined) {
    return undefined;
  }
  return signal === "SIGTERM" ? 143 : 130;
}

function resolveExitCodeFromExit(
  exit: Exit.Exit<void, unknown>,
  state: CliExecutionState,
  signalReceived: HostSignal | undefined,
): number {
  if (Exit.isSuccess(exit)) {
    return signalExitCode(signalReceived) ?? state.exitCode;
  }
  if (Cause.hasInterruptsOnly(exit.cause)) {
    return signalExitCode(signalReceived) ?? 130;
  }
  return isZeroErrorShowHelp(Cause.squash(exit.cause)) ? 0 : 1;
}

function createAbortLinkedController(externalSignal: AbortSignal | undefined): {
  readonly controller: AbortController;
  readonly detachExternal: () => void;
} {
  const controller = new AbortController();
  if (!externalSignal) {
    return { controller, detachExternal: () => {} };
  }
  if (externalSignal.aborted) {
    controller.abort(externalSignal.reason);
    return { controller, detachExternal: () => {} };
  }
  const onAbort = () => controller.abort(externalSignal.reason);
  externalSignal.addEventListener("abort", onAbort, { once: true });
  return {
    controller,
    detachExternal: () => {
      externalSignal.removeEventListener("abort", onAbort);
    },
  };
}

function resolveTtyFlags(
  options: RunCliOptions,
  stdio: Stdio.Stdio,
): Effect.Effect<{
  readonly stdinIsTTY: boolean;
  readonly stdoutIsTTY: boolean;
  readonly stderrIsTTY: boolean;
}> {
  return Effect.gen(function* () {
    const stdinIsTTY =
      options.isStdinTTY ?? options.isTTY ?? (yield* stdio.stdinIsTerminal);
    const stdoutIsTTY =
      options.isStdoutTTY ?? options.isTTY ?? (yield* stdio.stdoutIsTerminal);
    const stderrIsTTY =
      options.isStderrTTY ?? options.isTTY ?? (yield* stdio.stderrIsTerminal);
    return { stdinIsTTY, stdoutIsTTY, stderrIsTTY };
  });
}

function createRawProcessOutput(): {
  readonly output: OutputPort;
  readonly flush: () => Promise<void>;
} {
  const pending = new Set<Promise<void>>();
  const writeTo = (
    stream: typeof process.stdout | typeof process.stderr,
    line: string,
  ) => {
    const promise = new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      stream.write(`${line}\n`, done);
    });
    pending.add(promise);
    void promise.finally(() => {
      pending.delete(promise);
    });
  };
  const flush = async (): Promise<void> => {
    if (pending.size === 0) {
      return;
    }
    await Promise.all(pending);
    await flush();
  };
  return {
    output: {
      writeStdout: (line) => writeTo(process.stdout, line),
      writeStderr: (line) => writeTo(process.stderr, line),
    },
    flush,
  };
}

function writeFormattedStderr(
  message: string,
  baseEnv: EnvMap,
  stderrIsTTY: boolean,
  output: OutputPort | undefined,
): Effect.Effect<void> {
  const pc = getColors({ env: baseEnv, isTTY: stderrIsTTY });
  const msg = pc.red(message);
  if (output) {
    return Effect.sync(() => output.writeStderr(msg));
  }
  return Console.error(msg);
}

function formatErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function attachCliSignalShutdown(params: {
  readonly options: RunCliOptions;
  readonly baseEnv: EnvMap;
  readonly stderrIsTTY: boolean;
  readonly state: CliExecutionState;
  readonly controller: AbortController;
  readonly onSignal: (signal: HostSignal) => void;
}): { readonly detach: () => void } {
  const { options, baseEnv, stderrIsTTY, state, controller, onSignal } = params;
  if (!options.signals) {
    return { detach: () => {} };
  }
  return attachHostSignals({
    onShutdown: (signal) => {
      onSignal(signal);
      if (!controller.signal.aborted) {
        controller.abort(new Error(`Received ${signal}`));
      }
    },
    signals: options.signals,
    ...(options.output ? { output: options.output } : {}),
    exit: () => {},
    forceExitOnSecondSignal: false,
    formatFirstSignalMessage: (signal) => {
      const pc = getColors({ env: baseEnv, isTTY: stderrIsTTY });
      return state.daemonStarted
        ? pc.yellow(`\nReceived ${signal}. Shutting down DevTools daemon...`)
        : `Received ${signal}. Shutting down...`;
    },
  });
}

/**
 * Runs the CLI as an Effect requiring only standard platform services (`CliRuntimeServices`).
 * Resolves to a numeric exit code (`0`, `1`, `130`, `143`) and never calls `process.exit`.
 */
export const runCliEffect = (
  args: ReadonlyArray<string>,
  options: RunCliOptions = {},
): Effect.Effect<number, never, CliRuntimeServices> =>
  Effect.gen(function* () {
    const baseEnv = options.env ?? {};
    const stdio = yield* Stdio.Stdio;
    const { stdinIsTTY, stdoutIsTTY, stderrIsTTY } = yield* resolveTtyFlags(
      options,
      stdio,
    );

    const scope = yield* Scope.make("sequential");
    const lazyStore = createLazyLighthouseStoreEffect(baseEnv);
    const state: CliExecutionState = {
      exitCode: 0,
      daemonStarted: false,
    };

    yield* Scope.addFinalizer(
      scope,
      Effect.promise(async () => {
        if (!state.daemonStarted) {
          await lazyStore.closeStore();
        }
      }),
    );

    const { controller, detachExternal } = createAbortLinkedController(
      options.signal,
    );
    let signalReceived: HostSignal | undefined;
    const signalHandle = attachCliSignalShutdown({
      options,
      baseEnv,
      stderrIsTTY,
      state,
      controller,
      onSignal: (signal) => {
        signalReceived = signal;
      },
    });

    let daemonFinalizerAdded = false;
    const ensureDaemonFinalizer = () => {
      if (
        !daemonFinalizerAdded &&
        state.daemonStarted &&
        state.daemonInstance
      ) {
        daemonFinalizerAdded = true;
        const daemonInstance = state.daemonInstance;
        return Scope.addFinalizer(
          scope,
          Effect.promise(async () => {
            await daemonInstance.stop();
          }),
        );
      }
      return Effect.void;
    };

    const closeAll = Effect.uninterruptible(
      Effect.suspend(() => ensureDaemonFinalizer()).pipe(
        Effect.andThen(Effect.suspend(() => Scope.close(scope, Exit.void))),
        Effect.ensuring(
          Effect.sync(() => {
            signalHandle.detach();
            detachExternal();
          }),
        ),
      ),
    );

    const abortAndClose = () =>
      Effect.sync(() => {
        if (!controller.signal.aborted) {
          controller.abort(new Error("Interrupted"));
        }
      }).pipe(Effect.andThen(closeAll.pipe(Effect.ignore)));

    const commandExit = yield* runEffectCliTree(
      args,
      { ...options, signal: controller.signal },
      { baseEnv, lazyStore, stdinIsTTY, stdoutIsTTY, stderrIsTTY, state },
    ).pipe(Effect.onInterrupt(abortAndClose), Effect.exit);

    if (state.daemonStarted && state.daemonInstance) {
      const teardownExit = yield* waitForAbort(controller.signal).pipe(
        Effect.onInterrupt(abortAndClose),
        Effect.andThen(closeAll.pipe(Effect.exit)),
      );
      if (Exit.isFailure(teardownExit)) {
        yield* writeFormattedStderr(
          `Error during daemon shutdown: ${formatErrorMessage(Cause.squash(teardownExit.cause))}`,
          baseEnv,
          stderrIsTTY,
          options.output,
        );
        return 1;
      }
      return 0;
    }

    yield* closeAll.pipe(Effect.ignore);
    if (
      Exit.isFailure(commandExit) &&
      !Cause.hasInterruptsOnly(commandExit.cause)
    ) {
      const squashed = Cause.squash(commandExit.cause);
      if (!isZeroErrorShowHelp(squashed) && !isHandledCliError(squashed)) {
        yield* writeFormattedStderr(
          formatErrorMessage(squashed),
          baseEnv,
          stderrIsTTY,
          options.output,
        );
      }
    }
    return resolveExitCodeFromExit(commandExit, state, signalReceived);
  });

/**
 * Parses CLI arguments and dispatches the matched command on `BunServices.layer`.
 * Returns the numeric exit code (`0`, `1`, `130`, `143`) and never calls `process.exit`.
 */
export async function runCli(
  argv: ReadonlyArray<string> = process.argv,
  options: RunCliOptions = {},
): Promise<number> {
  const args = argv.slice(2);
  // Bypass Bun's globalThis.console.error ANSI wrapping on PTY / FORCE_COLOR=1+NO_COLOR=1.
  const effect = runCliEffect(args, {
    ...options,
    signals: options.signals ?? process,
    env: options.env ?? process.env,
  });
  if (options.output) {
    return Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
  }
  const raw = createRawProcessOutput();
  try {
    return await Effect.runPromise(
      effect.pipe(
        Effect.provide(buildConsoleLayer(raw.output)),
        Effect.provide(BunServices.layer),
      ),
    );
  } finally {
    await raw.flush();
  }
}

function createForceExitSignalAdapter(
  source: SignalSourcePort,
  exit: ExitPort,
): {
  readonly port: SignalSourcePort;
  readonly detachAll: () => void;
} {
  let firstReceived = false;
  const activeListeners = new Map<HostSignal, Set<() => void>>();

  const forceExit = (signal: HostSignal) => {
    if (firstReceived) {
      exit(signal === "SIGTERM" ? 143 : 130);
      return;
    }
    firstReceived = true;
    const listeners = activeListeners.get(signal);
    if (listeners) {
      for (const listener of Array.from(listeners)) {
        listener();
      }
    }
  };

  const onSigint = () => forceExit("SIGINT");
  const onSigterm = () => forceExit("SIGTERM");
  source.on("SIGINT", onSigint);
  source.on("SIGTERM", onSigterm);

  return {
    port: {
      on: (event, listener) => {
        let set = activeListeners.get(event);
        if (!set) {
          set = new Set();
          activeListeners.set(event, set);
        }
        set.add(listener);
      },
      off: (event, listener) => {
        activeListeners.get(event)?.delete(listener);
      },
    },
    detachAll: () => {
      source.off("SIGINT", onSigint);
      source.off("SIGTERM", onSigterm);
      activeListeners.clear();
    },
  };
}

/**
 * Executes the CLI entrypoint when invoked as the main executable script.
 * Isolates `process.exit` and second-signal force exit strictly to this host boundary.
 */
export function executeCliMain(
  isMain: boolean,
  deps?: {
    argv?: ReadonlyArray<string> | undefined;
    signals?: SignalSourcePort | undefined;
    output?: OutputPort | undefined;
    env?: EnvMap | undefined;
    exit?: ExitPort | undefined;
  },
): Promise<number> | undefined {
  if (!isMain) {
    return undefined;
  }
  const output = deps?.output;
  const env = deps?.env ?? process.env;
  const pc = getColors({ env, isTTY: isStreamTTY(process.stderr) });
  const writeFatal = output
    ? (msg: string) => output.writeStderr(msg)
    : (msg: string) => process.stderr.write(`${msg}\n`);
  const exit: ExitPort = deps?.exit ?? defaultExit;
  const signalAdapter = createForceExitSignalAdapter(
    deps?.signals ?? process,
    exit,
  );

  return runCli(deps?.argv, {
    ...deps,
    env,
    signals: signalAdapter.port,
  })
    .then((code) => {
      signalAdapter.detachAll();
      exit(code);
      return code;
    })
    .catch((err) => {
      signalAdapter.detachAll();
      writeFatal(pc.red(String(err)));
      exit(1);
      return 1;
    });
}

void executeCliMain(import.meta.main);
