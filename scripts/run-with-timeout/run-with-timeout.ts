/** Default per-task timeout in seconds (5 minutes). */
export const DEFAULT_TIMEOUT_SECONDS = 300;

/** Grace period between `SIGTERM` and `SIGKILL` when a timed-out process does not exit. */
export const DEFAULT_KILL_GRACE_MS = 2_000;

/** Exit code returned when a command exceeds its timeout (matching GNU `timeout`). */
export const TIMEOUT_EXIT_CODE = 124;

/** Parsed CLI arguments for `run-with-timeout.ts`. */
export interface ParsedRunWithTimeoutArgs {
  readonly timeoutSeconds: number;
  readonly command: readonly string[];
}

function parseTimeoutSeconds(raw: string | undefined): number {
  const value = raw === undefined ? Number.NaN : Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(
      `Invalid timeout value "${raw ?? ""}". Expected a positive number of seconds.`,
    );
  }
  return value;
}

/**
 * Parses optional `--timeout <seconds>` (or `--timeout=<seconds>`) and an
 * optional `--` separator preceding the target command.
 *
 * @param argv - CLI arguments excluding the runtime executable and script path.
 * @returns Validated timeout duration and command array.
 * @throws When the timeout value is invalid or no command is supplied.
 */
export function parseRunWithTimeoutArgs(
  argv: readonly string[],
): ParsedRunWithTimeoutArgs {
  let timeoutSeconds = DEFAULT_TIMEOUT_SECONDS;
  let index = 0;

  while (index < argv.length) {
    const arg = argv[index];
    if (arg === "--") {
      index += 1;
      break;
    }
    if (arg === "--timeout") {
      timeoutSeconds = parseTimeoutSeconds(argv[index + 1]);
      index += 2;
      continue;
    }
    if (arg !== undefined && arg.startsWith("--timeout=")) {
      timeoutSeconds = parseTimeoutSeconds(arg.slice("--timeout=".length));
      index += 1;
      continue;
    }
    break;
  }

  const command = argv.slice(index);
  if (command.length === 0) {
    throw new Error(
      "Missing command to execute. Usage: run-with-timeout.ts [--timeout <seconds>] -- <command> [args...]",
    );
  }

  return { timeoutSeconds, command };
}

/** Injectable platform and process-termination seams for {@link killProcessTree}. */
export interface KillProcessTreeDeps {
  /** Platform override (`process.platform` by default). */
  readonly platform?: NodeJS.Platform;
  /** POSIX signal sender override (`process.kill` by default). */
  readonly killPid?: (pid: number, signal: NodeJS.Signals) => void;
  /** Command runner override used for Windows `taskkill`. */
  readonly runCommand?: (cmd: readonly string[]) => Promise<number>;
}

/**
 * Spawns a helper command asynchronously with stdio ignored and resolves with its exit code.
 */
export async function defaultRunCommand(
  cmd: readonly string[],
): Promise<number> {
  const proc = Bun.spawn([...cmd], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  return proc.exited;
}

const defaultKillPid = (pid: number, signal: NodeJS.Signals): void => {
  process.kill(pid, signal);
};

/**
 * Terminates a child process and its descendants across POSIX and Windows.
 *
 * @param pid - Root child process ID spawned with `detached: true` on POSIX.
 * @param signal - Signal to deliver on POSIX platforms.
 * @param deps - Optional seam overrides for platform, `process.kill`, and `taskkill`.
 */
export async function killProcessTree(
  pid: number,
  signal: NodeJS.Signals,
  deps: KillProcessTreeDeps = {},
): Promise<void> {
  const platform = deps.platform ?? process.platform;
  if (platform === "win32") {
    const run = deps.runCommand ?? defaultRunCommand;
    try {
      await run(["taskkill", "/pid", String(pid), "/T", "/F"]);
    } catch {
      // taskkill unavailable or process tree already exited.
    }
    return;
  }
  const killPid = deps.killPid ?? defaultKillPid;
  try {
    killPid(-pid, signal);
  } catch {
    // Process group already exited.
  }
}

/** Options for {@link runWithTimeout}. */
export interface RunWithTimeoutOptions extends KillProcessTreeDeps {
  /** Command executable and arguments to run. */
  readonly command: readonly string[];
  /** Timeout duration in seconds (defaults to {@link DEFAULT_TIMEOUT_SECONDS}). */
  readonly timeoutSeconds?: number;
  /** Grace period in milliseconds before escalating from `SIGTERM` to `SIGKILL`. */
  readonly killGraceMs?: number;
  /** Diagnostic writer seam (defaults to `process.stderr.write`). */
  readonly writeStderr?: (message: string) => void;
  /** Process-tree termination seam (defaults to {@link killProcessTree}). */
  readonly killTree?: typeof killProcessTree;
}

const defaultWriteStderr = (message: string): void => {
  process.stderr.write(message);
};

/**
 * Runs a subprocess with inherited stdio and kills its full process tree on timeout.
 *
 * @param options - Command, timeout duration, and optional injectable seams.
 * @returns The subprocess exit code, or {@link TIMEOUT_EXIT_CODE} (`124`) on timeout.
 */
export async function runWithTimeout(
  options: RunWithTimeoutOptions,
): Promise<number> {
  const timeoutSeconds = options.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
  const killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
  const platform = options.platform ?? process.platform;
  const writeStderr = options.writeStderr ?? defaultWriteStderr;
  const killTree = options.killTree ?? killProcessTree;
  const killDeps: KillProcessTreeDeps = {
    platform,
    killPid: options.killPid,
    runCommand: options.runCommand,
  };

  const proc = Bun.spawn([...options.command], {
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
    detached: platform !== "win32",
  });

  let timedOut = false;
  let graceKillFired = false;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;

  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    writeStderr(
      `[run-with-timeout] TIMEOUT after ${timeoutSeconds}s while running: ${options.command.join(" ")} (pid=${proc.pid}). Terminating process tree...\n`,
    );
    void killTree(proc.pid, "SIGTERM", killDeps);
    graceTimer = setTimeout(() => {
      graceKillFired = true;
      void killTree(proc.pid, "SIGKILL", killDeps);
    }, killGraceMs);
  }, timeoutSeconds * 1_000);

  const signalListeners: ReadonlyArray<readonly [NodeJS.Signals, () => void]> =
    [
      ["SIGINT", () => void killTree(proc.pid, "SIGINT", killDeps)],
      ["SIGTERM", () => void killTree(proc.pid, "SIGTERM", killDeps)],
    ];
  for (const [signal, listener] of signalListeners) {
    process.on(signal, listener);
  }

  try {
    const exitCode = await proc.exited;
    return timedOut ? TIMEOUT_EXIT_CODE : exitCode;
  } finally {
    clearTimeout(timeoutTimer);
    if (graceTimer !== undefined) {
      clearTimeout(graceTimer);
    }
    for (const [signal, listener] of signalListeners) {
      process.off(signal, listener);
    }
    if (timedOut && !graceKillFired) {
      await killTree(proc.pid, "SIGKILL", killDeps);
    }
  }
}

/** Injectable seams for {@link runWithTimeoutMain}. */
export interface RunWithTimeoutMainDeps extends Omit<
  RunWithTimeoutOptions,
  "command" | "timeoutSeconds"
> {
  /** Exit callback seam (defaults to `process.exit`). */
  readonly exit?: (code: number) => void;
  /** Runner seam (defaults to {@link runWithTimeout}). */
  readonly run?: typeof runWithTimeout;
}

/**
 * CLI entrypoint for `scripts/run-with-timeout/run-with-timeout.ts`.
 *
 * @param isMain - Whether the module is executing as the primary Bun entrypoint.
 * @param argv - CLI arguments to parse (defaults to `process.argv.slice(2)`).
 * @param deps - Optional seam overrides for testing.
 * @returns Exit code when `isMain` is true, otherwise `undefined`.
 */
export async function runWithTimeoutMain(
  isMain: boolean,
  argv: readonly string[] = process.argv.slice(2),
  deps: RunWithTimeoutMainDeps = {},
): Promise<number | undefined> {
  if (!isMain) return undefined;
  const writeStderr = deps.writeStderr ?? defaultWriteStderr;
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  const run = deps.run ?? runWithTimeout;

  try {
    const parsed = parseRunWithTimeoutArgs(argv);
    const code = await run({ ...deps, ...parsed });
    exit(code);
    return code;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    writeStderr(`[run-with-timeout] ERROR: ${message}\n`);
    exit(1);
    return 1;
  }
}

void runWithTimeoutMain(import.meta.main);
