export interface WorkflowCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

export interface WorkflowCommandOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

export class WorkflowCommandTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowCommandTimeoutError";
  }
}

export interface WorkflowIoRuntime {
  exec: (
    command: string,
    args: readonly string[],
    options?: WorkflowCommandOptions,
  ) => Promise<WorkflowCommandResult>;
  writeStdout: (message: string) => void;
  writeStderr: (message: string) => void;
  homeDir: string;
}

/**
 * Narrows an unknown value to a plain key-value record.
 *
 * @param value - Unknown value to check.
 * @returns True when `value` is a non-null, non-array object.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses newline-delimited JSON pages (e.g. `gh api --paginate`) into records.
 *
 * @param rawOut - Raw paginated stdout.
 * @returns Parsed JSON page objects.
 */
function parseJsonlPages(rawOut: string): Record<string, unknown>[] {
  const pages: Record<string, unknown>[] = [];
  for (const line of rawOut.trim().split("\n")) {
    if (!line.trim()) continue;
    const page: unknown = JSON.parse(line);
    if (isRecord(page)) pages.push(page);
  }
  return pages;
}

/**
 * Extracts PR author login and review thread nodes from paginated GraphQL output.
 *
 * @param rawOut - Raw `gh api graphql --paginate` stdout.
 * @returns Parsed review thread pages with normalized lowercase PR author login.
 */
export function parseReviewThreadPages(
  rawOut: string,
): Array<{ prAuthor: string; nodes: Record<string, unknown>[] }> {
  const result: Array<{ prAuthor: string; nodes: Record<string, unknown>[] }> =
    [];
  for (const page of parseJsonlPages(rawOut)) {
    const data = page.data;
    if (!isRecord(data)) continue;
    const repo = data.repository;
    if (!isRecord(repo) || !isRecord(repo.pullRequest)) continue;
    const pr = repo.pullRequest;
    const prAuthor =
      isRecord(pr.author) && typeof pr.author.login === "string"
        ? pr.author.login.toLowerCase()
        : "";
    const threads = pr.reviewThreads;
    if (!isRecord(threads) || !Array.isArray(threads.nodes)) continue;
    const nodes = threads.nodes.filter(isRecord);
    result.push({ prAuthor, nodes });
  }
  return result;
}

/**
 * Counts unresolved review threads from paginated GraphQL output.
 *
 * @param rawOut - Raw `gh api graphql --paginate` stdout.
 * @returns Number of unresolved review threads.
 */
export function countUnresolvedThreads(rawOut: string): number {
  let unresolved = 0;
  for (const page of parseReviewThreadPages(rawOut)) {
    for (const node of page.nodes) {
      if (node.isResolved === false) unresolved++;
    }
  }
  return unresolved;
}

/**
 * Extracts raw check-run objects from paginated `check-runs` API output.
 *
 * @param rawOut - Raw `gh api --paginate` stdout for commit check-runs.
 * @returns Array of check-run record objects.
 */
export function parseCheckRunRecords(
  rawOut: string,
): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  for (const page of parseJsonlPages(rawOut)) {
    if (!Array.isArray(page.check_runs)) continue;
    for (const run of page.check_runs) {
      if (isRecord(run)) records.push(run);
    }
  }
  return records;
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
      if (opts?.timeoutMs !== undefined && opts.timeoutMs <= 0) {
        return {
          exitCode: 124,
          stdout: "",
          stderr: "Command timed out",
          timedOut: true,
        };
      }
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
      let timedOut = false;
      const timer =
        opts?.timeoutMs !== undefined
          ? setTimeout(() => {
              timedOut = true;
              proc.kill();
            }, opts.timeoutMs)
          : undefined;
      try {
        const [stdout, stderr, exitCode] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        if (timedOut) {
          return {
            exitCode: 124,
            stdout,
            stderr: stderr || `Command timed out after ${opts?.timeoutMs}ms`,
            timedOut: true,
          };
        }
        return { exitCode, stdout, stderr };
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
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
 * @param options - Optional working directory, environment overrides, or timeout in milliseconds.
 * @returns Captured stdout.
 */
export async function execOrThrow(
  runtime: Pick<WorkflowIoRuntime, "exec">,
  command: string,
  args: readonly string[],
  label: string,
  options?: WorkflowCommandOptions,
): Promise<string> {
  const res = await runtime.exec(command, args, options);
  if (res.timedOut) {
    throw new WorkflowCommandTimeoutError(
      `${label} timed out: ${res.stderr.trim() || "deadline exceeded"}`,
    );
  }
  if (res.exitCode !== 0) {
    throw new Error(
      `${label} failed: ${res.stderr.trim() || res.stdout.trim()}`,
    );
  }
  return res.stdout;
}
