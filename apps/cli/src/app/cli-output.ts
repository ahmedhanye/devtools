import type { OutputPort } from "@devtools/core/node";
import * as CliOutput from "effect/cli/CliOutput";
import * as Prompt from "effect/cli/Prompt";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Terminal from "effect/Terminal";

export function formatStderrError(
  message: string,
  stderrColor: boolean,
): string {
  return stderrColor ? `\x1b[31m${message}\x1b[0m` : message;
}

export function createOutputAdapter(output: OutputPort | undefined): {
  readonly writeStdout: (text: string) => Effect.Effect<void>;
  readonly writeStderr: (text: string) => Effect.Effect<void>;
} {
  if (output) {
    return {
      writeStdout: (text) =>
        Effect.sync(() => {
          output.writeStdout(text);
        }),
      writeStderr: (text) =>
        Effect.sync(() => {
          output.writeStderr(text);
        }),
    };
  }
  return {
    writeStdout: (text) => Console.log(text),
    writeStderr: (text) => Console.error(text),
  };
}

function formatHelpDocWithBase(
  base: CliOutput.Formatter,
  doc: Parameters<CliOutput.Formatter["formatHelpDoc"]>[0],
): string {
  return base.formatHelpDoc(doc).replace(
    // oxlint-disable-next-line no-control-regex -- preserve ANSI bold wrapper on SUBCOMMANDS heading
    /(^|\n)(\x1b\[1m)?SUBCOMMANDS(\x1b\[0m)?(\n|$)/,
    "$1$2COMMANDS$3$4",
  );
}

export function createCliFormatter(colors: {
  readonly stdout: boolean;
  readonly stderr: boolean;
}): {
  readonly formatter: CliOutput.Formatter;
  readonly formatStderrHelpDoc: CliOutput.Formatter["formatHelpDoc"];
} {
  const stdoutBase = CliOutput.defaultFormatter({ colors: colors.stdout });
  const stderrBase = CliOutput.defaultFormatter({ colors: colors.stderr });
  return {
    formatter: {
      formatHelpDoc: (doc) => formatHelpDocWithBase(stdoutBase, doc),
      formatCliError: (err) => stderrBase.formatCliError(err),
      formatError: (err) => stderrBase.formatError(err),
      formatErrors: (errors) => stderrBase.formatErrors(errors),
      formatVersion: (_name, version) => version,
    },
    formatStderrHelpDoc: (doc) => formatHelpDocWithBase(stderrBase, doc),
  };
}

export function createCliPresenter(
  formatter: CliOutput.Formatter,
  formatStderrHelpDoc: CliOutput.Formatter["formatHelpDoc"],
  io: ReturnType<typeof createOutputAdapter>,
): CliOutput.Presenter {
  return {
    present: (event) => {
      if (event._tag === "Help") {
        return io.writeStdout(formatter.formatHelpDoc(event.helpDoc));
      }
      if (event._tag === "Version") {
        return io.writeStdout(
          formatter.formatVersion(event.name, event.version),
        );
      }
      return io
        .writeStderr(formatStderrHelpDoc(event.helpDoc))
        .pipe(
          Effect.andThen(io.writeStderr(formatter.formatErrors(event.errors))),
        );
    },
  };
}

export function buildConsoleLayer(
  output: OutputPort | undefined,
): Layer.Layer<never> {
  if (!output) {
    return Layer.empty;
  }
  const writeOut = (...args: ReadonlyArray<unknown>) => {
    output.writeStdout(args.map(String).join(" "));
  };
  const writeErr = (...args: ReadonlyArray<unknown>) => {
    output.writeStderr(args.map(String).join(" "));
  };
  const customConsole: Console.Console = {
    assert: () => {},
    clear: () => {},
    count: () => {},
    countReset: () => {},
    debug: writeErr,
    dir: () => {},
    dirxml: () => {},
    error: writeErr,
    group: () => {},
    groupCollapsed: () => {},
    groupEnd: () => {},
    info: writeOut,
    log: writeOut,
    table: () => {},
    time: () => {},
    timeEnd: () => {},
    timeLog: () => {},
    trace: writeErr,
    warn: writeErr,
  };
  return Layer.succeed(Console.Console, customConsole);
}

export function createTerminalConfirmPort(
  terminal: Terminal.Terminal,
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  signal: AbortSignal | undefined,
): (opts: {
  message: string;
  default?: boolean | undefined;
}) => Promise<boolean> {
  return (opts) =>
    Effect.runPromise(
      Prompt.run(
        Prompt.Confirm({
          message: opts.message,
          initial: opts.default ?? true,
        }),
      ).pipe(
        Effect.provideService(Terminal.Terminal, terminal),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
      ),
      { signal },
    );
}
