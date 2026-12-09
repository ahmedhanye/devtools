import { APP_VERSION, type EnvMap } from "@devtools/core";
import type {
  ExitPort,
  OutputPort,
  SignalSourcePort,
} from "@devtools/core/node";
import type { DatabaseAccessMode, DbHandle } from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import { Command, CommanderError } from "commander";
import { registerBrowserCommands } from "../commands/browser";
import { registerLighthouseCommands } from "../commands/lighthouse";
import { registerUpdateCommand } from "../commands/update";
import { registerWebCommand } from "../commands/web";
import { getColors } from "../shared/terminal";

/**
 * Optional composition-root host seams forwarded into registered CLI subcommands.
 */
export interface CreateProgramDeps {
  /** Optional lazy Lighthouse store opener (defaults to dynamic `@devtools/db` + `@devtools/lighthouse` import). */
  openStore?: (options?: {
    env?: EnvMap;
  }) => Promise<LighthouseStore> | LighthouseStore;
  /** Optional callback closing the active composition-root database handle. */
  closeStore?: () => void;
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

async function upgradeOutdatedDatabase(
  dbPath: string,
  env?: EnvMap,
): Promise<void> {
  const {
    DatabaseCompatibilityError,
    openDb,
    readLiveDaemonInfo,
    resolveDaemonPidPath,
  } = await import("@devtools/db");

  const live = readLiveDaemonInfo(resolveDaemonPidPath({ dbPath }));
  if (live) {
    throw new DatabaseCompatibilityError(
      "daemon_active",
      dbPath,
      `Cannot upgrade database while devtools web (PID ${live.pid}) is running.`,
    );
  }
  const handle = openDb({
    path: dbPath,
    env,
    idleTimeoutMs: 0,
  });
  try {
    handle.ensureReady();
  } finally {
    handle.close();
  }
}

async function runDatabasePreflight(
  mode: Exclude<DatabaseAccessMode, "none">,
  deps?: CreateProgramDeps,
): Promise<void> {
  const {
    DatabaseCompatibilityError,
    assertInspectionCompatible,
    inspectDatabase,
    resolveDatabaseTargetPath,
  } = await import("@devtools/db");

  const targetPath = resolveDatabaseTargetPath({ env: deps?.env });
  if (targetPath === ":memory:") {
    return;
  }

  const inspection = inspectDatabase({ path: targetPath, mode });
  assertInspectionCompatible(inspection);

  if (inspection.status !== "outdated") {
    return;
  }

  if (mode === "read") {
    throw new DatabaseCompatibilityError(
      "outdated",
      inspection.path,
      `Database "${inspection.path}" schema is outdated (${inspection.pendingCount} pending migration${inspection.pendingCount === 1 ? "" : "s"}).`,
    );
  }

  await upgradeOutdatedDatabase(inspection.path, deps?.env);
}

/**
 * Creates a lazy, dynamically imported SQLite-backed {@link LighthouseStore} controller.
 *
 * Defers importing `@devtools/db` and `@devtools/lighthouse` until a DB-using command
 * executes so DB-free invocations (`--help`, `--version`, `browser status`) pay zero
 * SQLite/Drizzle module parse cost.
 *
 * @param defaultEnv - Optional environment map fallback when openStore is called without env.
 * @returns Lazy `{ openStore, closeStore }` lifecycle pair owned by the CLI composition root.
 */
export function createLazyLighthouseStore(defaultEnv?: EnvMap): {
  openStore: (options?: { env?: EnvMap }) => Promise<LighthouseStore>;
  closeStore: () => void;
} {
  let activeDb: DbHandle | null = null;

  const closeStore = (): void => {
    if (activeDb !== null) {
      const handle = activeDb;
      activeDb = null;
      handle.close();
    }
  };

  const openStore = async (options?: {
    env?: EnvMap;
  }): Promise<LighthouseStore> => {
    closeStore();
    const env = options?.env ?? defaultEnv;
    const [{ openDb }, { createLighthouseStore }] = await Promise.all([
      import("@devtools/db"),
      import("@devtools/lighthouse/wiring"),
    ]);
    const db = openDb({ env });
    activeDb = db;
    return createLighthouseStore({ db, env });
  };

  return { openStore, closeStore };
}

async function checkLiveDaemon(env?: EnvMap): Promise<boolean> {
  const { readLiveDaemonInfo, resolveDaemonPidPath } =
    await import("@devtools/db");
  return readLiveDaemonInfo(resolveDaemonPidPath({ env })) !== null;
}

function registerSubcommands(program: Command, deps?: CreateProgramDeps): void {
  const {
    openStore,
    closeStore,
    signal,
    signals,
    output,
    exit,
    onDaemonStarted,
    env,
  } = deps ?? {};
  const fallbackStore = openStore ? undefined : createLazyLighthouseStore(env);

  registerWebCommand(program, {
    signal,
    signals,
    output,
    exit,
    onDaemonStarted,
    env,
  });
  registerBrowserCommands(program, {
    signal,
    output,
    exit,
    env,
  });
  registerLighthouseCommands(program, {
    openStore: openStore ?? fallbackStore?.openStore,
    closeStore: closeStore ?? fallbackStore?.closeStore,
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
  const exit = deps?.exit ?? ((code: number) => process.exit(code));
  exit(1);
  throw new CommanderError(1, "DATABASE_PREFLIGHT_FAILED", message);
}

async function handlePreActionPreflight(
  actionCommand: Command,
  deps?: CreateProgramDeps,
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
    await runDatabasePreflight(mode, deps);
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

  program
    .name("devtools")
    .description("DevTools Developer CLI")
    .version(APP_VERSION)
    .enablePositionalOptions();

  program.hook("preAction", (_thisCommand, actionCommand) =>
    handlePreActionPreflight(actionCommand, deps),
  );

  registerSubcommands(program, deps);

  return program;
}
