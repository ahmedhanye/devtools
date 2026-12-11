export interface WorkflowCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface WorkflowIoRuntime {
  exec: (
    command: string,
    args: readonly string[],
    options?: { cwd?: string; env?: Record<string, string | undefined> },
  ) => Promise<WorkflowCommandResult>;
  writeStdout: (message: string) => void;
  writeStderr: (message: string) => void;
  homeDir: string;
}

/**
 * Builds the default Bun subprocess and stdout/stderr IO runtime for workflow CLIs.
 *
 * @param env - Optional environment map override for testing.
 * @returns Production {@link WorkflowIoRuntime}.
 */
export function createBaseWorkflowRuntime(
  env: Record<string, string | undefined> = process.env,
): WorkflowIoRuntime {
  return {
    exec: async (cmd, args, opts) => {
      const proc = Bun.spawn([cmd, ...args], {
        cwd: opts?.cwd,
        env: {
          ...process.env,
          GH_PAGER: "cat",
          PAGER: "cat",
          ...opts?.env,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { exitCode, stdout, stderr };
    },
    writeStdout: (msg) => process.stdout.write(`${msg}\n`),
    writeStderr: (msg) => process.stderr.write(`${msg}\n`),
    homeDir: env.HOME ?? "",
  };
}

/**
 * Parses CLI arguments, handles `--help`, and dispatches the workflow body.
 *
 * @param argv - CLI arguments excluding executable and script path.
 * @param runtime - Output runtime for usage and parse errors.
 * @param parseArgs - Argument parser returning options with a `help` flag.
 * @param getUsage - Usage string formatter for `--help`.
 * @param execute - Callback invoked with parsed options when `--help` is false.
 * @returns Exit code (`0` for `--help`, `2` on parse error, or `execute` result).
 */
export async function runWorkflowCli<TOptions extends { help: boolean }>(
  argv: readonly string[],
  runtime: Pick<WorkflowIoRuntime, "writeStdout" | "writeStderr">,
  parseArgs: (args: readonly string[]) => TOptions,
  getUsage: () => string,
  execute: (options: TOptions) => Promise<number>,
): Promise<number> {
  let options: TOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    runtime.writeStderr(error instanceof Error ? error.message : String(error));
    return 2;
  }

  if (options.help) {
    runtime.writeStdout(getUsage());
    return 0;
  }

  return execute(options);
}

/**
 * Runs a workflow CLI entrypoint when executed directly via `import.meta.main`.
 *
 * @param isMain - Whether the module is executed directly.
 * @param runner - CLI runner returning the process exit code.
 * @param createRuntime - Factory building the runtime when `isMain` is true.
 * @param argv - CLI argument vector.
 * @returns Exit code when `isMain` is true, otherwise `undefined`.
 */
export async function runWorkflowCliMain<TRuntime>(
  isMain: boolean,
  runner: (args: readonly string[], rt: TRuntime) => Promise<number>,
  createRuntime: () => TRuntime,
  argv: readonly string[] = process.argv.slice(2),
): Promise<number | undefined> {
  if (!isMain) return undefined;
  const code = await runner(argv, createRuntime());
  process.exitCode = code;
  return code;
}

/**
 * Executes a subprocess via {@link WorkflowIoRuntime.exec} and throws on non-zero exit.
 *
 * @param runtime - Workflow IO runtime.
 * @param command - Executable name.
 * @param args - Argument list.
 * @param label - Human-readable action label for error context.
 * @param options - Optional working directory or environment overrides.
 * @returns Captured stdout.
 */
export async function execOrThrow(
  runtime: Pick<WorkflowIoRuntime, "exec">,
  command: string,
  args: readonly string[],
  label: string,
  options?: { cwd?: string; env?: Record<string, string | undefined> },
): Promise<string> {
  const res = await runtime.exec(command, args, options);
  if (res.exitCode !== 0) {
    throw new Error(
      `${label} failed: ${res.stderr.trim() || res.stdout.trim()}`,
    );
  }
  return res.stdout;
}
