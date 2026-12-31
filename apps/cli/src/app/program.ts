import { APP_VERSION, type EnvMap } from "@devtools/core";
import type { OutputPort } from "@devtools/core/node";
import type { DatabaseAccessMode } from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import * as Argument from "effect/cli/Argument";
import * as CliConfig from "effect/cli/CliConfig";
import * as CliError from "effect/cli/CliError";
import * as CliOutput from "effect/cli/CliOutput";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as LogLevel from "effect/LogLevel";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import type * as Stdio from "effect/Stdio";
import * as Terminal from "effect/Terminal";

import { shouldEnableColor } from "../shared/terminal";
import {
  makeBoolFlag,
  makeInvalidFlagError,
  makeOptionalFlag,
  makeOptionalStringFlag,
  optionalField,
  parseCategoriesFlag,
  parseIntFlag,
  parseNonEmptyFlag,
  parsePortFlag,
  validateFailUnderSegments,
} from "./cli-flags";
import {
  buildConsoleLayer,
  createCliFormatter,
  createCliPresenter,
  createOutputAdapter,
  createTerminalConfirmPort,
} from "./cli-output";
import {
  CliPreflightError,
  createLazyLighthouseStoreEffect,
  defaultCheckLiveDaemon,
  runDatabasePreflightEffect,
  withObservability,
  type CliExecutionState,
  type LazyLighthouseStore,
} from "./cli-preflight";

export { buildConsoleLayer, createLazyLighthouseStoreEffect };
export type { CliExecutionState, LazyLighthouseStore };

export type CliRuntimeServices =
  | FileSystem.FileSystem
  | Path.Path
  | Terminal.Terminal
  | ChildProcessSpawner.ChildProcessSpawner
  | Stdio.Stdio;

export interface CliAdapterOptions {
  readonly env?: EnvMap | undefined;
  readonly output?: OutputPort | undefined;
  readonly preflightDb?: boolean | undefined;
  readonly openStore?:
    | ((options?: {
        env?: EnvMap;
      }) => Promise<LighthouseStore> | LighthouseStore)
    | undefined;
  readonly openDbService?: LazyLighthouseStore["openDbService"] | undefined;
  readonly getActiveDb?: LazyLighthouseStore["getActiveDb"] | undefined;
  readonly closeStore?: (() => Promise<void> | void) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly isTTY?: boolean | undefined;
  readonly isStdoutTTY?: boolean | undefined;
  readonly isStderrTTY?: boolean | undefined;
  readonly isStdinTTY?: boolean | undefined;
  readonly confirm?:
    | ((opts: {
        message: string;
        default?: boolean | undefined;
      }) => Promise<boolean>)
    | undefined;
  readonly checkLiveDaemon?:
    | ((env?: EnvMap) => Promise<boolean> | boolean)
    | undefined;
}

const loadLighthouse = () => import("../commands/lighthouse");

function resolveEffectiveEnv(
  baseEnv: EnvMap,
  logLevel: Option.Option<LogLevel.LogLevel>,
): EnvMap {
  return Option.match(logLevel, {
    onNone: () => baseEnv,
    onSome: (level) => ({ ...baseEnv, DEVTOOLS_LOG_LEVEL: level }),
  });
}

export function isHandledCliError(error: unknown): boolean {
  return CliError.isCliError(error) || Schema.is(CliPreflightError)(error);
}

interface CommandBuilderContext {
  readonly options: CliAdapterOptions;
  readonly state: CliExecutionState;
  readonly stdinIsTTY: boolean;
  readonly stdoutIsTTY: boolean;
  readonly stderrIsTTY: boolean;
  readonly commandOutput: OutputPort;
  readonly terminal: Terminal.Terminal;
  readonly fileSystem: FileSystem.FileSystem;
  readonly pathService: Path.Path;
  readonly openStore: NonNullable<CliAdapterOptions["openStore"]>;
  readonly getActiveDb: LazyLighthouseStore["getActiveDb"];
  readonly closeStore: () => Promise<void> | void;
  readonly preflight: (
    mode: Exclude<DatabaseAccessMode, "none">,
  ) => Effect.Effect<void, CliPreflightError>;
  readonly runWithCommandEnv: (
    fn: (
      effectiveEnv: EnvMap,
    ) => Effect.Effect<number, never, CliRuntimeServices>,
  ) => Effect.Effect<void, CliPreflightError, CliRuntimeServices>;
  readonly runLazyCommand: <TMod>(
    load: () => Promise<TMod>,
    invoke: (mod: TMod, effectiveEnv: EnvMap) => Promise<number>,
  ) => Effect.Effect<void, CliPreflightError, CliRuntimeServices>;
  readonly runLazyEffectCommand: <TMod>(
    load: () => Promise<TMod>,
    invoke: (
      mod: TMod,
      effectiveEnv: EnvMap,
    ) => Effect.Effect<number, never, CliRuntimeServices>,
  ) => Effect.Effect<void, CliPreflightError, CliRuntimeServices>;
}

function buildWebCommand(ctx: CommandBuilderContext) {
  const baseOutputDeps = {
    output: ctx.commandOutput,
    isStderrTTY: ctx.stderrIsTTY,
    isStdoutTTY: ctx.stdoutIsTTY,
  };
  return Command.make(
    "web",
    {
      port: makeOptionalFlag(
        "port",
        "number",
        "Port to bind (default: 4000)",
        parsePortFlag,
        "p",
      ),
      host: makeOptionalFlag(
        "host",
        "string",
        "Host to bind (default: 127.0.0.1)",
        (raw) => parseNonEmptyFlag("host", raw),
        "H",
      ),
      staticDir: makeOptionalFlag(
        "static-dir",
        "path",
        "Static asset directory",
        (raw) => parseNonEmptyFlag("static-dir", raw),
        "s",
      ),
    },
    (input) =>
      ctx.runWithCommandEnv((effectiveEnv) =>
        Effect.gen(function* () {
          const { runWebCommand } = yield* Effect.promise(
            () => import("../commands/web"),
          );
          const canPrompt = ctx.stdinIsTTY && ctx.stdoutIsTTY;
          const outcome = yield* Effect.promise(() =>
            runWebCommand(
              {
                ...optionalField("port", input.port),
                ...optionalField("host", input.host),
                ...optionalField("staticDir", input.staticDir),
                env: effectiveEnv,
              },
              {
                ...baseOutputDeps,
                isInteractive: () => canPrompt,
                confirm:
                  ctx.options.confirm ??
                  (canPrompt
                    ? createTerminalConfirmPort(
                        ctx.terminal,
                        ctx.fileSystem,
                        ctx.pathService,
                        ctx.options.signal,
                      )
                    : undefined),
                getDb: ctx.getActiveDb,
                disposeDb: ctx.closeStore,
                signal: ctx.options.signal,
                onDaemonStarted: (instance) => {
                  ctx.state.daemonStarted = true;
                  ctx.state.daemonInstance = instance;
                },
              },
            ),
          );
          return outcome.exitCode;
        }),
      ),
  ).pipe(
    Command.withDescription("Start the unified local loopback daemon"),
    Command.provideEffectDiscard(ctx.preflight("read-write")),
  );
}

function buildBrowserCommand(ctx: CommandBuilderContext) {
  const baseOutputDeps = {
    output: ctx.commandOutput,
    isStderrTTY: ctx.stderrIsTTY,
    isStdoutTTY: ctx.stdoutIsTTY,
  };
  const signalEnv = (effectiveEnv: EnvMap) => ({
    env: effectiveEnv,
    ...(ctx.options.signal ? { signal: ctx.options.signal } : {}),
  });

  const statusCmd = Command.make(
    "status",
    {
      json: makeBoolFlag("json", "Output browser status as JSON"),
      chromePath: makeOptionalStringFlag(
        "chrome-path",
        "path",
        "Specify an explicit browser binary path to test",
      ),
      path: makeOptionalStringFlag(
        "path",
        "dir",
        "Custom directory to probe managed cache in",
      ),
    },
    (input) =>
      ctx.runLazyCommand(
        () => import("../commands/browser"),
        ({ runBrowserStatusCommand }, effectiveEnv) =>
          runBrowserStatusCommand(
            {
              json: input.json,
              ...optionalField("chromePath", input.chromePath),
              ...optionalField("path", input.path),
              ...signalEnv(effectiveEnv),
            },
            baseOutputDeps,
          ),
      ),
  ).pipe(
    Command.withDescription(
      "Check resolution status of Chromium-compatible browsers",
    ),
  );

  const installCmd = Command.make(
    "install",
    {
      path: makeOptionalFlag(
        "path",
        "dir",
        "Custom directory to download and unpack browser into",
        (raw) => parseNonEmptyFlag("path", raw),
      ),
    },
    (input) =>
      ctx.runLazyCommand(
        () => import("../commands/browser"),
        ({ runBrowserInstallCommand }, effectiveEnv) =>
          runBrowserInstallCommand(
            {
              ...optionalField("path", input.path),
              ...signalEnv(effectiveEnv),
            },
            baseOutputDeps,
          ),
      ),
  ).pipe(
    Command.withDescription(
      "Install Chrome for Testing (chrome-headless-shell@stable) into managed cache",
    ),
  );

  return Command.make("browser").pipe(
    Command.withDescription(
      "Manage and inspect local browser provisioning for audit tools",
    ),
    Command.withSubcommands([statusCmd, installCmd]),
  );
}

function buildLighthouseCommand(ctx: CommandBuilderContext) {
  const lhOutputDeps = {
    output: ctx.commandOutput,
    isStderrTTY: ctx.stderrIsTTY,
    isStdoutTTY: ctx.stdoutIsTTY,
    openStore: ctx.openStore,
  };
  const readPreflight = ctx.preflight("read");
  const withReadPreflight = <const Name extends string, Input, C, E, R>(
    cmd: Command.Command<Name, Input, C, E, R>,
    description: string,
  ) =>
    cmd.pipe(
      Command.withDescription(description),
      Command.provideEffectDiscard(readPreflight),
    );

  const listCmd = withReadPreflight(
    Command.make(
      "list",
      {
        url: makeOptionalStringFlag(
          "url",
          "url",
          "Filter runs by target URL",
          "u",
        ),
        formFactor: Flag.Literals("form-factor", [
          "mobile",
          "desktop",
        ] as const).pipe(
          Flag.withAlias("m"),
          Flag.optional,
          Flag.withDescription("Filter runs by emulation form factor"),
        ),
        limit: makeOptionalFlag(
          "limit",
          "number",
          "Maximum number of runs to return (default: 10)",
          (raw) => parseIntFlag("limit", raw, 0, "a non-negative integer"),
          "l",
        ),
        json: makeBoolFlag("json", "Output audit records as JSON"),
      },
      (input) =>
        ctx.runLazyCommand(
          loadLighthouse,
          ({ runLighthouseListCommand }, effectiveEnv) =>
            runLighthouseListCommand(
              {
                ...optionalField("url", input.url),
                ...optionalField("formFactor", input.formFactor),
                ...optionalField("limit", input.limit),
                json: input.json,
                env: effectiveEnv,
              },
              lhOutputDeps,
            ),
        ),
    ),
    "List historical Lighthouse audit runs from SQLite",
  );

  const diffCmd = withReadPreflight(
    Command.make(
      "diff",
      {
        id1: Argument.String("id1").pipe(
          Argument.withDescription("Baseline run ID or unique prefix"),
        ),
        id2: Argument.String("id2").pipe(
          Argument.withDescription("Comparison run ID or unique prefix"),
        ),
        json: makeBoolFlag("json", "Output pairwise differences as JSON"),
      },
      (input) =>
        ctx.runLazyCommand(loadLighthouse, (lh, effectiveEnv) =>
          lh.runLighthouseDiffCommand(
            input.id1,
            input.id2,
            { json: input.json, env: effectiveEnv },
            lhOutputDeps,
          ),
        ),
    ),
    "Display score, CWV, and insight deltas between two audit runs",
  );

  const openCmd = withReadPreflight(
    Command.make(
      "open",
      {
        id: Argument.String("id").pipe(
          Argument.optional,
          Argument.withDescription(
            "Run ID or unique prefix (defaults to latest)",
          ),
        ),
      },
      (input) =>
        ctx.runLazyEffectCommand(loadLighthouse, (lh, effectiveEnv) =>
          lh.runLighthouseOpenCommandEffect(
            Option.getOrUndefined(input.id),
            { env: effectiveEnv },
            lhOutputDeps,
          ),
        ),
    ),
    "Open the standalone HTML report artifact in the default browser",
  );

  return Command.make(
    "lighthouse",
    {
      url: Argument.String("url").pipe(
        Argument.optional,
        Argument.withDescription("Target URL to audit (http:// or https://)"),
      ),
      agent: makeBoolFlag(
        "agent",
        "Format output for AI coding agents (~500 tokens, zero ANSI)",
      ),
      json: makeBoolFlag("json", "Emit machine-readable JSON output to stdout"),
      failUnder: Flag.String("fail-under").pipe(
        Flag.withAlias("f"),
        Flag.atLeast(0),
        Flag.withMetavar("rules"),
        Flag.withDescription(
          "Assert performance budgets (e.g. perf:90,lcp:2500)",
        ),
      ),
      runs: makeOptionalFlag(
        "runs",
        "number",
        "Number of audit runs to perform",
        (raw) => parseIntFlag("runs", raw, 1, "a positive integer"),
        "r",
      ),
      formFactor: Flag.Literals("form-factor", [
        "mobile",
        "desktop",
      ] as const).pipe(
        Flag.optional,
        Flag.withDescription("Device emulation form factor (default: mobile)"),
      ),
      throttlingMethod: Flag.Literals("throttling-method", [
        "simulate",
        "devtools",
        "provided",
      ] as const).pipe(
        Flag.optional,
        Flag.withDescription(
          "Network and CPU throttling method (default: simulate)",
        ),
      ),
      chromePath: makeOptionalStringFlag(
        "chrome-path",
        "path",
        "Custom Chromium binary path override",
      ),
      sandbox: Flag.Boolean("sandbox").pipe(
        Flag.withDefault(true),
        Flag.withDescription(
          "Enable Chromium sandboxing (--no-sandbox disables)",
        ),
      ),
      artifactsDir: makeOptionalStringFlag(
        "artifacts-dir",
        "dir",
        "Custom directory to store report artifacts",
      ),
      categories: makeOptionalFlag(
        "categories",
        "categories",
        "Comma-separated list of Lighthouse categories to audit",
        parseCategoriesFlag,
      ),
    },
    (input) =>
      Effect.gen(function* () {
        const targetUrl = Option.getOrUndefined(input.url);
        if (targetUrl === undefined) {
          return yield* new CliError.ShowHelp({
            commandPath: ["devtools", "lighthouse"],
            errors: [],
          });
        }
        yield* ctx.runWithCommandEnv((effectiveEnv) =>
          Effect.gen(function* () {
            const { runLighthouseAuditCommand } = yield* Effect.promise(
              () => import("../commands/lighthouse"),
            );
            return yield* Effect.promise(() =>
              runLighthouseAuditCommand(
                targetUrl,
                {
                  agent: input.agent,
                  json: input.json,
                  ...(input.failUnder.length > 0
                    ? { failUnder: [...input.failUnder] }
                    : {}),
                  ...optionalField("runs", input.runs),
                  ...optionalField("formFactor", input.formFactor),
                  ...optionalField("throttlingMethod", input.throttlingMethod),
                  ...optionalField("chromePath", input.chromePath),
                  sandbox: input.sandbox,
                  ...optionalField("artifactsDir", input.artifactsDir),
                  ...optionalField("categories", input.categories),
                  env: effectiveEnv,
                  ...(ctx.options.signal ? { signal: ctx.options.signal } : {}),
                },
                { ...lhOutputDeps, signal: ctx.options.signal },
              ),
            );
          }),
        );
        return undefined;
      }),
  ).pipe(
    Command.withDescription(
      "Execute Lighthouse performance audits and query audit history",
    ),
    Command.validate((input) => {
      if (input.failUnder.length === 0) return Effect.void;
      return Effect.gen(function* () {
        yield* validateFailUnderSegments(input.failUnder);
        const { parseBudgetRules } = yield* Effect.promise(
          () => import("../commands/lighthouse"),
        );
        yield* Effect.try({
          try: () => parseBudgetRules([...input.failUnder]),
          catch: (err) =>
            makeInvalidFlagError(
              "fail-under",
              input.failUnder.join(","),
              err instanceof Error ? err.message : String(err),
            ),
        });
      });
    }),
    Command.provideEffectDiscard((input) =>
      Option.isSome(input.url) ? ctx.preflight("read-write") : Effect.void,
    ),
    Command.withSubcommands([listCmd, diffCmd, openCmd]),
  );
}

function buildUpdateCommand(ctx: CommandBuilderContext) {
  return Command.make(
    "update",
    {
      check: makeBoolFlag(
        "check",
        "Check for available updates without installing",
      ),
      force: makeBoolFlag(
        "force",
        "Force update even if already up to date or managed by mise/asdf/rtx/aqua",
      ),
      json: makeBoolFlag("json", "Emit machine-readable JSON output"),
    },
    (input) =>
      ctx.runLazyEffectCommand(
        () => import("../commands/update"),
        ({ runUpdateCommandEffect }, effectiveEnv) =>
          Effect.map(
            runUpdateCommandEffect(
              {
                check: input.check,
                force: input.force,
                json: input.json,
                env: effectiveEnv,
              },
              {
                env: effectiveEnv,
                signal: ctx.options.signal,
                isTTY: ctx.stderrIsTTY,
                log: (msg) => {
                  ctx.commandOutput.writeStdout(msg);
                },
                error: (msg) => {
                  ctx.commandOutput.writeStderr(msg);
                },
                checkLiveDaemon:
                  ctx.options.checkLiveDaemon ?? defaultCheckLiveDaemon,
              },
            ),
            (outcome) => outcome.exitCode,
          ),
      ),
  ).pipe(
    Command.withDescription(
      "Update the standalone devtools binary to the latest release",
    ),
  );
}

/**
 * Runs the private `effect/cli` command tree inside an Effect using standard platform services.
 */
export const runEffectCliTree = (
  args: ReadonlyArray<string>,
  options: CliAdapterOptions,
  runtime: {
    readonly baseEnv: EnvMap;
    readonly lazyStore: LazyLighthouseStore;
    readonly stdinIsTTY: boolean;
    readonly stdoutIsTTY: boolean;
    readonly stderrIsTTY: boolean;
    readonly state: CliExecutionState;
  },
): Effect.Effect<void, CliError.CliError, CliRuntimeServices> =>
  Effect.gen(function* () {
    const { baseEnv, lazyStore, stdinIsTTY, stdoutIsTTY, stderrIsTTY, state } =
      runtime;
    const shouldPreflight =
      options.preflightDb ?? options.openStore === undefined;
    const openDbService = options.openDbService ?? lazyStore.openDbService;
    const output = options.output;
    const io = createOutputAdapter(output);
    const consoleService = yield* Console.Console;
    const commandOutput: OutputPort = output ?? {
      writeStdout: (line) => {
        consoleService.log(line);
      },
      writeStderr: (line) => {
        consoleService.error(line);
      },
    };
    const terminal = yield* Terminal.Terminal;
    const fileSystem = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;

    const stdoutColor = shouldEnableColor({
      env: baseEnv,
      isTTY: stdoutIsTTY,
    });
    const stderrColor = shouldEnableColor({
      env: baseEnv,
      isTTY: stderrIsTTY,
    });
    const { formatter, formatStderrHelpDoc } = createCliFormatter({
      stdout: stdoutColor,
      stderr: stderrColor,
    });
    const presenter = createCliPresenter(formatter, formatStderrHelpDoc, io);

    const resolveCommandEnv = Effect.map(
      Effect.serviceOption(GlobalFlag.LogLevel),
      (opt) => resolveEffectiveEnv(baseEnv, Option.flatten(opt)),
    );

    const runWithCommandEnv: CommandBuilderContext["runWithCommandEnv"] = (
      fn,
    ) =>
      Effect.gen(function* () {
        const effectiveEnv = yield* resolveCommandEnv;
        state.exitCode = yield* withObservability(
          fn(effectiveEnv),
          effectiveEnv,
          io.writeStderr,
          stderrColor,
          state,
        );
      });

    const ctx: CommandBuilderContext = {
      options,
      state,
      stdinIsTTY,
      stdoutIsTTY,
      stderrIsTTY,
      commandOutput,
      terminal,
      fileSystem,
      pathService,
      openStore: options.openStore ?? lazyStore.openStore,
      getActiveDb: options.getActiveDb ?? lazyStore.getActiveDb,
      closeStore: options.closeStore ?? lazyStore.closeStore,
      preflight: (mode) =>
        Effect.gen(function* () {
          const effectiveEnv = yield* resolveCommandEnv;
          yield* runDatabasePreflightEffect(
            mode,
            effectiveEnv,
            openDbService,
            shouldPreflight,
            io.writeStderr,
            stderrColor,
            state,
          );
        }),
      runWithCommandEnv,
      runLazyCommand: (load, invoke) =>
        runWithCommandEnv((effectiveEnv) =>
          Effect.promise(async () => invoke(await load(), effectiveEnv)),
        ),
      runLazyEffectCommand: (load, invoke) =>
        runWithCommandEnv((effectiveEnv) =>
          Effect.flatMap(Effect.promise(load), (mod) =>
            invoke(mod, effectiveEnv),
          ),
        ),
    };

    const rootCommand = Command.make(
      "devtools",
      {
        version: Flag.Boolean("version").pipe(
          Flag.withAlias("V"),
          Flag.withoutNegation,
          Flag.withDefault(false),
          Flag.withDescription("Show version information"),
        ),
      },
      (input) =>
        input.version
          ? presenter.present({
              _tag: "Version",
              name: "devtools",
              version: APP_VERSION,
            })
          : Effect.fail(
              new CliError.ShowHelp({
                commandPath: ["devtools"],
                errors: [],
              }),
            ),
    ).pipe(
      Command.withDescription("DevTools Developer CLI"),
      Command.withSubcommands([
        buildWebCommand(ctx),
        buildBrowserCommand(ctx),
        buildLighthouseCommand(ctx),
        buildUpdateCommand(ctx),
      ]),
    );

    const cliConfigLayer = CliConfig.layer({
      builtIns: [GlobalFlag.Help, GlobalFlag.Completions, GlobalFlag.LogLevel],
    });
    const outputLayer = Layer.mergeAll(
      CliOutput.layer(formatter),
      CliOutput.layerPresenter(presenter),
      buildConsoleLayer(output),
    );

    yield* Command.runWith(rootCommand, { version: APP_VERSION })(args).pipe(
      Effect.provide(Layer.mergeAll(cliConfigLayer, outputLayer)),
      Effect.catchTag("CliPreflightError", (err) =>
        Effect.fail(new CliError.UserError({ cause: err })),
      ),
    );
  });
