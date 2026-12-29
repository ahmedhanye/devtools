import { realpathSync } from "node:fs";
import { APP_VERSION, type EnvMap } from "@devtools/core";
import type {
  ExitPort,
  OutputPort,
  SignalSourcePort,
} from "@devtools/core/node";
import type {
  DatabaseAccessMode,
  DatabaseInspectionResult,
  DatabaseService,
  ManagedDatabase,
} from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import { Command, CommanderError } from "commander";
import { registerBrowserCommands } from "../commands/browser";
import { registerLighthouseCommands } from "../commands/lighthouse";
import { registerUpdateCommand } from "../commands/update";
import { registerWebCommand } from "../commands/web";
import { getColors } from "../shared/terminal";

/**
 * Lazy composition-root database/store lifecycle controller.
 */
export interface LazyLighthouseStore {
  openDbService: (options?: {
    env?: EnvMap;
    path?: string;
    initialInspection?: DatabaseInspectionResult;
  }) => Promise<DatabaseService>;
  getActiveDb: () => DatabaseService | undefined;
  openStore: (options?: { env?: EnvMap }) => Promise<LighthouseStore>;
  closeStore: () => Promise<void>;
}

/**
 * Optional composition-root host seams forwarded into registered CLI subcommands.
 */
export interface CreateProgramDeps {
  /** Optional lazy Lighthouse store opener (defaults to dynamic `@devtools/db` + `@devtools/lighthouse` import). */
  openStore?: (options?: {
    env?: EnvMap;
  }) => Promise<LighthouseStore> | LighthouseStore;
  /** Optional lazy DB service opener shared across preflight upgrades and subcommands. */
  openDbService?: LazyLighthouseStore["openDbService"];
  /** Optional accessor returning an already-opened composition-root `DatabaseService`. */
  getActiveDb?: LazyLighthouseStore["getActiveDb"];
  /** Optional callback disposing the active composition-root database runtime. */
  closeStore?: () => Promise<void> | void;
  /** Optional cancellation signal forwarded to short-lived commands (`browser`, `lighthouse`). */
  signal?: AbortSignal;
  /** Optional signal source port forwarded to `web`. */
  signals?: SignalSourcePort;
  /** Optional stdout/stderr port forwarded to all CLI subcommands. */
  output?: OutputPort;
  /** Optional exit handler forwarded to subcommands. */
  exit?: ExitPort;
  /** Callback invoked by `web` right before attaching daemon signal listeners. */
  onDaemonStarted?: () => void;
  /** Optional environment map seam forwarded to database preflight checks and subcommands. */
  env?: EnvMap;
  /**
   * Whether to run the `preAction` database preflight check.
   * Defaults to `true` when using the default store and `false` when a custom `openStore` is injected.
   */
  preflightDb?: boolean;
}

/**
 * Resolves the declarative database access mode (`"none"`, `"read"`, or `"read-write"`)
 * for a Commander action command.
 *
 * @param actionCommand - Matched Commander `Command` about to execute.
 * @returns Required database access mode for preflight validation.
 */
export function resolveCommandDbAccessMode(
  actionCommand: Command,
): DatabaseAccessMode {
  const name = actionCommand.name();
  const parentName = actionCommand.parent?.name();

  if (name === "web") {
    return "read-write";
  }
  if (
    parentName === "lighthouse" &&
    (name === "list" || name === "diff" || name === "open")
  ) {
    return "read";
  }
  if (name === "lighthouse" && actionCommand.args.length > 0) {
    return "read-write";
  }
  return "none";
}

async function runDatabasePreflight(
  mode: Exclude<DatabaseAccessMode, "none">,
  deps: CreateProgramDeps | undefined,
  openDbService: LazyLighthouseStore["openDbService"],
): Promise<void> {
  const [
    {
      assertInspectionCompatible,
      BunDbPlatformLayer,
      inspectDatabase,
      makeOutdatedDatabaseError,
      resolveDatabaseTargetPath,
    },
    Effect,
  ] = await Promise.all([import("@devtools/db"), import("effect/Effect")]);

  const targetPath = await resolveDatabaseTargetPath({
    env: deps?.env ?? process.env,
  });
  if (targetPath === ":memory:") {
    return;
  }

  const inspection = await Effect.runPromise(
    inspectDatabase({ path: targetPath, mode }).pipe(
      Effect.provide(BunDbPlatformLayer),
    ),
  );
  assertInspectionCompatible(inspection);

  if (inspection.status !== "outdated") {
    return;
  }

  if (mode === "read") {
    throw makeOutdatedDatabaseError(inspection);
  }

  const dbService = await openDbService({
    path: inspection.path,
    env: deps?.env,
    initialInspection: inspection,
  });
  await Effect.runPromise(dbService.ensureReady);
}

function canonicalizeTargetPath(rawTargetPath: string): string {
  if (rawTargetPath === ":memory:") {
    return rawTargetPath;
  }
  try {
    return realpathSync(rawTargetPath);
  } catch {
    return rawTargetPath;
  }
}

/**
 * Creates a lazy, dynamically imported SQLite-backed {@link LighthouseStore} controller.
 *
 * Defers importing `@devtools/db` and `@devtools/lighthouse` until a DB-using command
 * executes so DB-free invocations (`--help`, `--version`, `browser status`) pay zero
 * SQLite/Drizzle module parse cost.
 *
 * @param defaultEnv - Optional environment map fallback when openStore is called without env.
 * @returns Lazy `{ openDbService, getActiveDb, openStore, closeStore }` lifecycle owned by the CLI composition root.
 */
export function createLazyLighthouseStore(
  defaultEnv?: EnvMap,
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
    const env = options?.env ?? defaultEnv ?? process.env;
    const { createManagedDatabase, resolveDatabaseTargetPath } =
      await import("@devtools/db");
    const targetPath = canonicalizeTargetPath(
      await resolveDatabaseTargetPath({
        customPath: options?.path,
        env,
      }),
    );
    if (activeDb !== null && activeDbPath === targetPath) {
      return activeDb.db;
    }
    await closeStore();
    const managed = createManagedDatabase({
      path: options?.path,
      env,
      initialInspection: options?.initialInspection,
    });
    activeDb = managed;
    activeDbPath = targetPath;
    return managed.db;
  };

  const getActiveDb = (): DatabaseService | undefined => activeDb?.db;

  const openStore = async (options?: {
    env?: EnvMap;
  }): Promise<LighthouseStore> => {
    const env = resolveHostEnv(options?.env ?? defaultEnv);
    const [db, { createLighthouseStore }] = await Promise.all([
      openDbService({ env }),
      import("@devtools/lighthouse/wiring"),
    ]);
    return createLighthouseStore({ db, env });
  };

  return { openDbService, getActiveDb, openStore, closeStore };
}

async function checkLiveDaemon(env?: EnvMap): Promise<boolean> {
  const [
    { BunDbPlatformLayer, readLiveDaemonInfo, resolveDaemonPidPath },
    Effect,
  ] = await Promise.all([import("@devtools/db"), import("effect/Effect")]);
  return Effect.runPromise(
    Effect.flatMap(
      resolveDaemonPidPath({ env: env ?? process.env }),
      (pidDir) => readLiveDaemonInfo(pidDir),
    ).pipe(
      Effect.map((info) => info !== null),
      Effect.provide(BunDbPlatformLayer),
    ),
  );
}

function resolveHostEnv(env: EnvMap | undefined): EnvMap {
  return env ?? process.env;
}

function registerSubcommands(
  program: Command,
  deps: CreateProgramDeps | undefined,
  sharedStore: LazyLighthouseStore | undefined,
): void {
  const {
    openStore,
    getActiveDb,
    closeStore,
    signal,
    signals,
    output,
    exit = (code: number) => {
      if (code !== 0) {
        throw new CommanderError(
          code,
          "COMMAND_EXIT",
          `Command exited with code ${code}`,
        );
      }
    },
    onDaemonStarted,
    env,
  } = deps ?? {};

  registerWebCommand(program, {
    signal,
    signals,
    output,
    exit,
    onDaemonStarted,
    getDb: getActiveDb ?? sharedStore?.getActiveDb,
    disposeDb: closeStore ?? sharedStore?.closeStore,
    env,
  });
  registerBrowserCommands(program, {
    signal,
    output,
    exit,
    env: resolveHostEnv(env),
  });
  registerLighthouseCommands(program, {
    openStore: openStore ?? sharedStore?.openStore,
    signal,
    output,
    exit,
    env,
  });
  registerUpdateCommand(program, {
    signal,
    exit,
    env,
    ...(output
      ? {
          log: (msg: string) => output.writeStdout(msg),
          error: (msg: string) => output.writeStderr(msg),
        }
      : {}),
    checkLiveDaemon,
  });
}

function reportPreflightError(err: unknown, deps?: CreateProgramDeps): never {
  const message = err instanceof Error ? err.message : String(err);
  const pc = getColors({ env: deps?.env });
  if (deps?.output) {
    deps.output.writeStderr(pc.red(message));
  } else {
    console.error(pc.red(message));
  }
  deps?.exit?.(1);
  throw new CommanderError(1, "DATABASE_PREFLIGHT_FAILED", message);
}

async function handlePreActionPreflight(
  actionCommand: Command,
  deps: CreateProgramDeps | undefined,
  openDbService: LazyLighthouseStore["openDbService"],
): Promise<void> {
  const shouldPreflight = deps?.preflightDb ?? deps?.openStore === undefined;
  if (!shouldPreflight) {
    return;
  }
  const mode = resolveCommandDbAccessMode(actionCommand);
  if (mode === "none") {
    return;
  }
  try {
    await runDatabasePreflight(mode, deps, openDbService);
  } catch (err) {
    reportPreflightError(err, deps);
  }
}

/**
 * Constructs the root Commander CLI program with `web`, `browser`, `lighthouse`, and `update` command hierarchies.
 *
 * @param deps - Optional composition-root host seams for signal, store, and I/O wiring.
 * @returns Configured Commander `Command` instance.
 */
export function createProgram(deps?: CreateProgramDeps): Command {
  const program = new Command();
  const fallbackStore =
    deps?.openStore && deps?.openDbService
      ? undefined
      : createLazyLighthouseStore(deps?.env);
  const openDbService = deps?.openDbService ?? fallbackStore?.openDbService;

  program
    .name("devtools")
    .description("DevTools Developer CLI")
    .version(APP_VERSION)
    .enablePositionalOptions();

  if (openDbService) {
    program.hook("preAction", (_thisCommand, actionCommand) =>
      handlePreActionPreflight(actionCommand, deps, openDbService),
    );
  }

  if (fallbackStore && !deps?.closeStore) {
    program.hook("postAction", async (_thisCommand, actionCommand) => {
      if (actionCommand.name() !== "web") {
        await fallbackStore.closeStore();
      }
    });
    // Commander skips postAction on rejection, so dispose fallbackStore here.
    const parseAsync = program.parseAsync.bind(program);
    program.parseAsync = async (argv, parseOptions) => {
      try {
        return await parseAsync(argv, parseOptions);
      } catch (err) {
        await fallbackStore.closeStore();
        throw err;
      }
    };
  }

  if (deps?.output) {
    const out = deps.output;
    program.configureOutput({
      writeOut: (str) => out.writeStdout(str.trimEnd()),
      writeErr: (str) => out.writeStderr(str.trimEnd()),
    });
  }
  if (deps?.exit) {
    const exit = deps.exit;
    program.exitOverride((err) => {
      exit(err.exitCode);
      throw err;
    });
  }

  registerSubcommands(program, deps, fallbackStore);

  return program;
}
