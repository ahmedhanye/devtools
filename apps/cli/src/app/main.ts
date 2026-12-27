import type { EnvMap } from "@devtools/core";
import {
  attachHostSignals,
  createTeardown,
  type ExitPort,
  type OutputPort,
  type SignalSourcePort,
} from "@devtools/core/node";
import { CommanderError } from "commander";
import { getColors } from "../shared/terminal";
import { createLazyLighthouseStore, createProgram } from "./program";

const pc = getColors();

const defaultExit: ExitPort = (code) => {
  process.exit(code);
};

/**
 * Parses CLI arguments and dispatches the matched command, displaying help when invoked with no subcommand.
 *
 * @param argv - Process argument vector (`process.argv`).
 * @param deps - Optional host signal, output, and exit ports for hermetic signal testing.
 */
export async function runCli(
  argv: string[] = process.argv,
  deps?: {
    signals?: SignalSourcePort;
    output?: OutputPort;
    exit?: ExitPort;
    env?: EnvMap;
  },
): Promise<void> {
  const teardown = createTeardown();
  const lazyStore = createLazyLighthouseStore(deps?.env);
  teardown.defer(() => lazyStore.closeStore());

  let resolveCommandSettled: (() => void) | undefined;
  const commandSettled = new Promise<void>((resolve) => {
    resolveCommandSettled = resolve;
  });
  teardown.defer(() => commandSettled);

  const exit: ExitPort = deps?.exit ?? defaultExit;
  const signalHandle = attachHostSignals({
    onShutdown: (signal) => teardown.run(new Error(`Received ${signal}`)),
    signals: deps?.signals,
    output: deps?.output,
    exit,
  });

  let daemonStarted = false;
  let deferredExitCode: number | undefined;
  const deferExit: ExitPort = (code) => {
    if (daemonStarted) {
      exit(code);
      return;
    }
    deferredExitCode ??= code;
  };
  try {
    const program = createProgram({
      openStore: lazyStore.openStore,
      openDbService: lazyStore.openDbService,
      getActiveDb: lazyStore.getActiveDb,
      closeStore: lazyStore.closeStore,
      preflightDb: true,
      signal: teardown.signal,
      signals: deps?.signals,
      output: deps?.output,
      exit: deferExit,
      env: deps?.env,
      onDaemonStarted: () => {
        daemonStarted = true;
        signalHandle.detach();
      },
    });

    await (argv.length <= 2
      ? Promise.resolve(program.outputHelp())
      : program.parseAsync(argv));
  } catch (err) {
    if (!(err instanceof CommanderError)) {
      throw err;
    }
  } finally {
    resolveCommandSettled?.();
    signalHandle.detach();
    if (!daemonStarted) {
      await teardown.run();
    }
  }

  if (deferredExitCode !== undefined) {
    exit(deferredExitCode);
  }
}

/**
 * Executes the CLI entrypoint when invoked as the main executable script.
 *
 * @param isMain - Whether the current module is running as the primary entrypoint.
 * @param deps - Optional argument vector and I/O/exit seams for hermetic testing.
 */
export function executeCliMain(
  isMain: boolean,
  deps?: {
    argv?: string[];
    signals?: SignalSourcePort;
    output?: OutputPort;
    exit?: ExitPort;
  },
): Promise<void> | undefined {
  if (!isMain) {
    return undefined;
  }
  const output = deps?.output;
  const writeFatal = output
    ? (msg: string) => output.writeStderr(msg)
    : (msg: string) => console.error(msg);
  const exit: ExitPort = deps?.exit ?? defaultExit;
  return runCli(deps?.argv, deps).catch((err) => {
    writeFatal(pc.red(String(err)));
    exit(1);
  });
}

void executeCliMain(import.meta.main);
