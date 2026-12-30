import { APP_VERSION, type EnvMap } from "@devtools/core";
import {
  createObservabilityLayer,
  createObservabilityLayerFromEnv,
  resolveObservabilityConfig,
  type OutputPort,
} from "@devtools/core/node";
import type {
  createManagedDatabase as CreateManagedDatabaseFn,
  DatabaseAccessMode,
  DatabaseInspectionResult,
  DatabaseService,
  ManagedDatabase,
} from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import type { BunServices as BunServicesType } from "@effect/platform-bun";
import * as Argument from "effect/cli/Argument";
import * as CliConfig from "effect/cli/CliConfig";
import * as CliError from "effect/cli/CliError";
import * as CliOutput from "effect/cli/CliOutput";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Prompt from "effect/cli/Prompt";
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
import type { DaemonInstance } from "../daemon";
import { shouldEnableColor } from "../shared/terminal";

/**
 * Standard Effect platform services required by {@link runCliEffect}.
 */
export type CliRuntimeServices =
  | FileSystem.FileSystem
  | Path.Path
  | Terminal.Terminal
  | ChildProcessSpawner.ChildProcessSpawner
  | Stdio.Stdio;

/**
 * Lazy composition-root database/store lifecycle controller.
 */
export interface LazyLighthouseStore {
  openDbService: (options?: {
    env?: EnvMap | undefined;
    path?: string | undefined;
    initialInspection?: DatabaseInspectionResult | undefined;
  }) => Promise<DatabaseService>;
  getActiveDb: () => DatabaseService | undefined;
  openStore: (options?: {
    env?: EnvMap | undefined;
  }) => Promise<LighthouseStore>;
  closeStore: () => Promise<void>;
}

/**
 * Internal execution state shared between the `effect/cli` adapter and `runCliEffect`.
 */
export interface CliExecutionState {
  exitCode: number;
  daemonStarted: boolean;
  daemonInstance?: DaemonInstance | undefined;
}

/**
 * Optional composition-root host seams for `runCli` / `runCliEffect`.
 */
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

class CliPreflightError extends Schema.TaggedError<CliPreflightError>()(
  "CliPreflightError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  readonly exitCode = 1;
  readonly code = "DATABASE_PREFLIGHT_FAILED" as const;
  override readonly name = "CliPreflightError";
}

function makeInvalidFlagError(
  option: string,
  value: string,
  expected: string,
): CliError.InvalidValue {
  return new CliError.InvalidValue({
    option,
    value,
    expected,
    kind: "flag",
  });
}

function resolveEffectiveEnv(
  baseEnv: EnvMap,
  logLevel: Option.Option<LogLevel.LogLevel>,
): EnvMap {
  return Option.match(logLevel, {
    onNone: () => baseEnv,
    onSome: (level) => ({ ...baseEnv, DEVTOOLS_LOG_LEVEL: level }),
  });
}

function createOutputAdapter(output: OutputPort | undefined): {
  readonly writeStdout: (text: string) => Effect.Effect<void>;
  readonly writeStderr: (text: string) => Effect.Effect<void>;
} {
  if (output) {
    return {
      writeStdout: (text) => Effect.sync(() => output.writeStdout(text)),
      writeStderr: (text) => Effect.sync(() => output.writeStderr(text)),
    };
  }
  return {
    writeStdout: (text) => Console.log(text),
    writeStderr: (text) => Console.error(text),
  };
}

function formatStderrError(message: string, stderrColor: boolean): string {
  return stderrColor ? `\x1b[31m${message}\x1b[0m` : message;
}

function withObservability<A, E, R>(
  eff: Effect.Effect<A, E, R>,
  env: EnvMap,
  writeStderr: (text: string) => Effect.Effect<void>,
  stderrColor: boolean,
  state: CliExecutionState,
): Effect.Effect<A, E | CliPreflightError, R> {
  return Effect.gen(function* () {
    const obsResult = yield* resolveObservabilityConfig(env).pipe(
      Effect.result,
    );
    if (obsResult._tag === "Failure") {
      const message = obsResult.failure.message;
      state.exitCode = 1;
      return yield* writeStderr(formatStderrError(message, stderrColor)).pipe(
        Effect.andThen(
          Effect.fail(
            new CliPreflightError({
              message,
              cause: obsResult.failure,
            }),
          ),
        ),
      );
    }
    return yield* eff.pipe(
      Effect.provide(createObservabilityLayer(obsResult.success)),
    );
  });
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

function createCliFormatter(colors: {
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

function createCliPresenter(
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

function createDbManagedInstance(
  path: string | undefined,
  env: EnvMap,
  initialInspection: DatabaseInspectionResult | undefined,
  createManagedDatabase: typeof CreateManagedDatabaseFn,
): ManagedDatabase {
  return createManagedDatabase({
    ...(path !== undefined ? { path } : {}),
    env,
    ...(initialInspection !== undefined ? { initialInspection } : {}),
  });
}

function canonicalizeTargetPath(
  rawTargetPath: string,
  platformLayer: typeof BunServicesType.layer,
): Promise<string> {
  return rawTargetPath === ":memory:"
    ? Promise.resolve(rawTargetPath)
    : Effect.runPromise(
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs
            .realPath(rawTargetPath)
            .pipe(Effect.catch(() => Effect.succeed(rawTargetPath))),
        ).pipe(Effect.provide(platformLayer)),
      );
}

function createLazyLighthouseStoreEffect(
  defaultEnv: EnvMap,
): LazyLighthouseStore {
  let activeDb: ManagedDatabase | null = null;
  let activeDbPath: string | null = null;

  const closeStore = async (): Promise<void> => {
    if (activeDb !== null) {
      const handle = activeDb;
      activeDb = null;
      activeDbPath = null;
      await handle.dispose();
    }
  };

  const openDbService: LazyLighthouseStore["openDbService"] = async (
    options,
  ) => {
    const env = options?.env ?? defaultEnv;
    const customPath = options?.path;
    const [
      { createManagedDatabase, resolveDatabaseTargetPath },
      { BunServices },
    ] = await Promise.all([
      import("@devtools/db"),
      import("@effect/platform-bun"),
    ]);
    const rawTargetPath = await resolveDatabaseTargetPath({
      ...(customPath !== undefined ? { customPath } : {}),
      env,
    });
    const targetPath = await canonicalizeTargetPath(
      rawTargetPath,
      BunServices.layer,
    );
    if (activeDb !== null && activeDbPath === targetPath) {
      return activeDb.db;
    }
    await closeStore();
    const managed = createDbManagedInstance(
      customPath,
      env,
      options?.initialInspection,
      createManagedDatabase,
    );
    activeDb = managed;
    activeDbPath = targetPath;
    return managed.db;
  };

  const getActiveDb = (): DatabaseService | undefined => activeDb?.db;

  const openStore = async (options?: {
    env?: EnvMap | undefined;
  }): Promise<LighthouseStore> => {
    const env = options?.env ?? defaultEnv;
    const [db, { createLighthouseStore }] = await Promise.all([
      openDbService({ env }),
      import("@devtools/lighthouse/wiring"),
    ]);
    return createLighthouseStore({ db, env });
  };

  return { openDbService, getActiveDb, openStore, closeStore };
}

function defaultCheckLiveDaemon(env?: EnvMap): Promise<boolean> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const { BunDbPlatformLayer, readLiveDaemonInfo, resolveDaemonPidPath } =
        yield* Effect.promise(() => import("@devtools/db"));
      const pidDir = yield* resolveDaemonPidPath({ env: env ?? {} }).pipe(
        Effect.provide(BunDbPlatformLayer),
      );
      const info = yield* readLiveDaemonInfo(pidDir).pipe(
        Effect.provide(BunDbPlatformLayer),
      );
      return info !== null;
    }),
  );
}

function runDatabasePreflightEffect(
  mode: Exclude<DatabaseAccessMode, "none">,
  env: EnvMap,
  openDbService: LazyLighthouseStore["openDbService"],
  shouldPreflight: boolean,
  writeStderr: (text: string) => Effect.Effect<void>,
  stderrColor: boolean,
  state: CliExecutionState,
): Effect.Effect<void, CliPreflightError> {
  if (!shouldPreflight) {
    return Effect.void;
  }
  return Effect.gen(function* () {
    const {
      assertInspectionCompatible,
      BunDbPlatformLayer,
      inspectDatabase,
      makeOutdatedDatabaseError,
      resolveDatabaseTargetPath,
    } = yield* Effect.promise(() => import("@devtools/db"));

    const targetPath = yield* Effect.tryPromise({
      try: () => resolveDatabaseTargetPath({ env }),
      catch: (err) => err,
    });
    if (targetPath === ":memory:") {
      return;
    }

    const inspection = yield* inspectDatabase({ path: targetPath, mode }).pipe(
      Effect.provide(BunDbPlatformLayer),
    );
    yield* Effect.try({
      try: () => assertInspectionCompatible(inspection),
      catch: (err) => err,
    });

    if (inspection.status !== "outdated") {
      return;
    }
    if (mode === "read") {
      yield* Effect.fail(makeOutdatedDatabaseError(inspection));
    } else {
      const dbService = yield* Effect.tryPromise({
        try: () =>
          openDbService({
            path: inspection.path,
            env,
            initialInspection: inspection,
          }),
        catch: (err) => err,
      });
      yield* dbService.ensureReady;
    }
  }).pipe(
    Effect.provide(createObservabilityLayerFromEnv(env)),
    Effect.catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      state.exitCode = 1;
      return writeStderr(formatStderrError(message, stderrColor)).pipe(
        Effect.andThen(
          Effect.fail(new CliPreflightError({ message, cause: err })),
        ),
      );
    }),
  );
}

function parsePortFlag(raw: string): Effect.Effect<number, CliError.CliError> {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return Effect.fail(
      makeInvalidFlagError("port", raw, "an integer between 0 and 65535"),
    );
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < 0 || parsed > 65535) {
    return Effect.fail(
      makeInvalidFlagError("port", raw, "an integer between 0 and 65535"),
    );
  }
  return Effect.succeed(parsed);
}

function parseNonEmptyFlag(
  option: string,
  raw: string,
): Effect.Effect<string, CliError.CliError> {
  if (raw.trim().length === 0) {
    return Effect.fail(makeInvalidFlagError(option, raw, "a non-empty string"));
  }
  return Effect.succeed(raw);
}

function parseIntFlag(
  option: string,
  raw: string,
  min: 0 | 1,
  expected: string,
): Effect.Effect<number, CliError.CliError> {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return Effect.fail(makeInvalidFlagError(option, raw, expected));
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < min) {
    return Effect.fail(makeInvalidFlagError(option, raw, expected));
  }
  return Effect.succeed(parsed);
}

const loadLighthouse = () => import("../commands/lighthouse");

const ALLOWED_LIGHTHOUSE_CATEGORIES = new Set([
  "performance",
  "accessibility",
  "best-practices",
  "seo",
]);

function parseCategoriesFlag(
  raw: string,
): Effect.Effect<string, CliError.CliError> {
  const allowedList =
    'comma-separated list of "performance", "accessibility", "best-practices", "seo"';
  for (const segment of raw.split(",")) {
    const trimmed = segment.trim();
    if (trimmed.length === 0 || !ALLOWED_LIGHTHOUSE_CATEGORIES.has(trimmed)) {
      return Effect.fail(makeInvalidFlagError("categories", raw, allowedList));
    }
  }
  return Effect.succeed(raw);
}

function validateFailUnderSegments(
  rawItems: ReadonlyArray<string>,
): Effect.Effect<void, CliError.CliError> {
  const joined = rawItems.join(",");
  for (const item of rawItems) {
    if (item.trim().length === 0) {
      return Effect.fail(
        makeInvalidFlagError(
          "fail-under",
          joined,
          'non-empty rule(s) formatted as "<metric>:<threshold>" or "<metric>=<threshold>"',
        ),
      );
    }
    for (const segment of item.split(",")) {
      if (segment.trim().length === 0) {
        return Effect.fail(
          makeInvalidFlagError(
            "fail-under",
            joined,
            'non-empty comma-separated rule(s) formatted as "<metric>:<threshold>" or "<metric>=<threshold>"',
          ),
        );
      }
    }
  }
  return Effect.void;
}

function optionalField<K extends string, V>(
  key: K,
  opt: Option.Option<V>,
): Partial<Record<K, V>> {
  if (Option.isNone(opt)) {
    return {};
  }
  const result: Partial<Record<K, V>> = {};
  result[key] = opt.value;
  return result;
}

export function buildConsoleLayer(
  output: OutputPort | undefined,
): Layer.Layer<never> {
  if (!output) {
    return Layer.empty;
  }
  const customConsole: Console.Console = {
    assert: () => {},
    clear: () => {},
    count: () => {},
    countReset: () => {},
    debug: (...args) => output.writeStderr(args.map(String).join(" ")),
    dir: () => {},
    dirxml: () => {},
    error: (...args) => output.writeStderr(args.map(String).join(" ")),
    group: () => {},
    groupCollapsed: () => {},
    groupEnd: () => {},
    info: (...args) => output.writeStdout(args.map(String).join(" ")),
    log: (...args) => output.writeStdout(args.map(String).join(" ")),
    table: () => {},
    time: () => {},
    timeEnd: () => {},
    timeLog: () => {},
    trace: (...args) => output.writeStderr(args.map(String).join(" ")),
    warn: (...args) => output.writeStderr(args.map(String).join(" ")),
  };
  return Layer.succeed(Console.Console, customConsole);
}

function makeBoolFlag(name: string, description: string) {
  return Flag.Boolean(name).pipe(
    Flag.withoutNegation,
    Flag.withDefault(false),
    Flag.withDescription(description),
  );
}

function makeOptionalFlag<A>(
  name: string,
  metavar: string,
  description: string,
  parser: (raw: string) => Effect.Effect<A, CliError.CliError>,
  alias?: string,
) {
  const base = alias
    ? Flag.String(name).pipe(Flag.withAlias(alias))
    : Flag.String(name);
  return base.pipe(
    Flag.optional,
    Flag.withMetavar(metavar),
    Flag.withDescription(description),
    Flag.mapEffect((opt) =>
      Option.isSome(opt)
        ? Effect.map(parser(opt.value), Option.some)
        : Effect.succeed(Option.none<A>()),
    ),
  );
}

function makeOptionalStringFlag(
  name: string,
  metavar: string,
  description: string,
  alias?: string,
) {
  const base = alias
    ? Flag.String(name).pipe(Flag.withAlias(alias))
    : Flag.String(name);
  return base.pipe(
    Flag.optional,
    Flag.withMetavar(metavar),
    Flag.withDescription(description),
  );
}

export function isHandledCliError(error: unknown): boolean {
  return CliError.isCliError(error) || error instanceof CliPreflightError;
}

function createTerminalConfirmPort(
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

/**
 * Runs the private `effect/cli` command tree inside an Effect using standard platform services.
 * Returns the resolved exit code and daemon ownership state without leaking `effect/cli` types.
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
): Effect.Effect<void, unknown, CliRuntimeServices> =>
  Effect.gen(function* () {
    const { baseEnv, lazyStore, stdinIsTTY, stdoutIsTTY, stderrIsTTY, state } =
      runtime;
    const shouldPreflight =
      options.preflightDb ?? options.openStore === undefined;
    const openStore = options.openStore ?? lazyStore.openStore;
    const openDbService = options.openDbService ?? lazyStore.openDbService;
    const getActiveDb = options.getActiveDb ?? lazyStore.getActiveDb;
    const closeStore = options.closeStore ?? lazyStore.closeStore;
    const output = options.output;
    const io = createOutputAdapter(output);
    const consoleService = yield* Console.Console;
    const commandOutput: OutputPort = output ?? {
      writeStdout: (line) => consoleService.log(line),
      writeStderr: (line) => consoleService.error(line),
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

    const preflight = (mode: Exclude<DatabaseAccessMode, "none">) =>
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
      });

    const runWithCommandEnv = (
      fn: (
        effectiveEnv: EnvMap,
      ) => Effect.Effect<number, unknown, CliRuntimeServices>,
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

    const runLazyCommand = <TMod>(
      load: () => Promise<TMod>,
      invoke: (mod: TMod, effectiveEnv: EnvMap) => Promise<number>,
    ) =>
      runWithCommandEnv((effectiveEnv) =>
        Effect.promise(async () => invoke(await load(), effectiveEnv)),
      );

    const runLazyEffectCommand = <TMod>(
      load: () => Promise<TMod>,
      invoke: (
        mod: TMod,
        effectiveEnv: EnvMap,
      ) => Effect.Effect<number, unknown, CliRuntimeServices>,
    ) =>
      runWithCommandEnv((effectiveEnv) =>
        Effect.flatMap(Effect.promise(load), (mod) =>
          invoke(mod, effectiveEnv),
        ),
      );

    const signalEnv = (effectiveEnv: EnvMap) => ({
      env: effectiveEnv,
      ...(options.signal ? { signal: options.signal } : {}),
    });

    const baseOutputDeps = {
      output: commandOutput,
      isStderrTTY: stderrIsTTY,
      isStdoutTTY: stdoutIsTTY,
    };

    const lhOutputDeps = {
      ...baseOutputDeps,
      openStore,
    };

    const webCommand = Command.make(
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
        runWithCommandEnv((effectiveEnv) =>
          Effect.gen(function* () {
            const { runWebCommand } = yield* Effect.promise(
              () => import("../commands/web"),
            );
            const canPrompt = stdinIsTTY && stdoutIsTTY;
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
                    options.confirm ??
                    (canPrompt
                      ? createTerminalConfirmPort(
                          terminal,
                          fileSystem,
                          pathService,
                          options.signal,
                        )
                      : undefined),
                  getDb: getActiveDb,
                  disposeDb: closeStore,
                  signal: options.signal,
                  onDaemonStarted: (instance) => {
                    state.daemonStarted = true;
                    state.daemonInstance = instance;
                  },
                },
              ),
            );
            return outcome.exitCode;
          }),
        ),
    ).pipe(
      Command.withDescription("Start the unified local loopback daemon"),
      Command.provideEffectDiscard(preflight("read-write")),
    );

    const browserStatusCommand = Command.make(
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
        runLazyCommand(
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

    const browserInstallCommand = Command.make(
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
        runLazyCommand(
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

    const browserCommand = Command.make("browser").pipe(
      Command.withDescription(
        "Manage and inspect local browser provisioning for audit tools",
      ),
      Command.withSubcommands([browserStatusCommand, browserInstallCommand]),
    );

    const readPreflight = preflight("read");
    const withReadPreflight = <
      const Name extends string,
      Input,
      ContextInput,
      E,
      R,
    >(
      cmd: Command.Command<Name, Input, ContextInput, E, R>,
      description: string,
    ) =>
      cmd.pipe(
        Command.withDescription(description),
        Command.provideEffectDiscard(readPreflight),
      );

    const lighthouseListCommand = withReadPreflight(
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
          runLazyCommand(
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

    const lighthouseDiffCommand = withReadPreflight(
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
          runLazyCommand(loadLighthouse, (lh, effectiveEnv) =>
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

    const lighthouseOpenCommand = withReadPreflight(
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
          runLazyEffectCommand(loadLighthouse, (lh, effectiveEnv) =>
            lh.runLighthouseOpenCommandEffect(
              Option.getOrUndefined(input.id),
              { env: effectiveEnv },
              lhOutputDeps,
            ),
          ),
      ),
      "Open the standalone HTML report artifact in the default browser",
    );

    const lighthouseCommand = Command.make(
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
        json: makeBoolFlag(
          "json",
          "Emit machine-readable JSON output to stdout",
        ),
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
          Flag.withDescription(
            "Device emulation form factor (default: mobile)",
          ),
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
            yield* new CliError.ShowHelp({
              commandPath: ["devtools", "lighthouse"],
              errors: [],
            });
          } else {
            yield* runWithCommandEnv((effectiveEnv) =>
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
                      ...optionalField(
                        "throttlingMethod",
                        input.throttlingMethod,
                      ),
                      ...optionalField("chromePath", input.chromePath),
                      sandbox: input.sandbox,
                      ...optionalField("artifactsDir", input.artifactsDir),
                      ...optionalField("categories", input.categories),
                      env: effectiveEnv,
                      ...(options.signal ? { signal: options.signal } : {}),
                    },
                    { ...lhOutputDeps, signal: options.signal },
                  ),
                );
              }),
            );
          }
        }),
    ).pipe(
      Command.withDescription(
        "Execute Lighthouse performance audits and query audit history",
      ),
      Command.validate((input) => {
        if (input.failUnder.length === 0) {
          return Effect.void;
        }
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
        Option.isSome(input.url) ? preflight("read-write") : Effect.void,
      ),
      Command.withSubcommands([
        lighthouseListCommand,
        lighthouseDiffCommand,
        lighthouseOpenCommand,
      ]),
    );

    const updateCommand = Command.make(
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
        runLazyEffectCommand(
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
                  signal: options.signal,
                  isTTY: stderrIsTTY,
                  log: (msg) => commandOutput.writeStdout(msg),
                  error: (msg) => commandOutput.writeStderr(msg),
                  checkLiveDaemon:
                    options.checkLiveDaemon ?? defaultCheckLiveDaemon,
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
        webCommand,
        browserCommand,
        lighthouseCommand,
        updateCommand,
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
    );
  });

export { createLazyLighthouseStoreEffect };
