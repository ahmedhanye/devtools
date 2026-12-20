import { readFileSync } from "node:fs";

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

export interface WorkflowRuntimeSeam {
  isStderrTty?: boolean;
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
  isStderrTty?: boolean;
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
 * Parses newline-delimited JSON chunks (e.g. `gh api --paginate`) into raw values.
 *
 * @param rawOut - Raw paginated stdout.
 * @returns Parsed JSON values in line order.
 */
export function parseJsonlChunks(rawOut: string): unknown[] {
  const chunks: unknown[] = [];
  for (const line of rawOut.trim().split("\n")) {
    if (!line.trim()) continue;
    chunks.push(JSON.parse(line));
  }
  return chunks;
}

/**
 * Parses newline-delimited JSON pages (e.g. `gh api --paginate`) into records.
 *
 * @param rawOut - Raw paginated stdout.
 * @returns Parsed JSON page objects.
 */
export function parseJsonlPages(rawOut: string): Record<string, unknown>[] {
  return parseJsonlChunks(rawOut).filter(isRecord);
}

/**
 * Extracts `pullRequest` GraphQL objects from paginated `gh api graphql --paginate` output.
 *
 * @param rawOut - Raw `gh api graphql --paginate` stdout.
 * @returns Array of `pullRequest` record objects.
 */
function parsePullRequestGraphqlPages(
  rawOut: string,
): Record<string, unknown>[] {
  const result: Record<string, unknown>[] = [];
  for (const page of parseJsonlPages(rawOut)) {
    const data = page.data;
    if (!isRecord(data)) continue;
    const repo = data.repository;
    if (!isRecord(repo) || !isRecord(repo.pullRequest)) continue;
    result.push(repo.pullRequest);
  }
  return result;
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
  for (const pr of parsePullRequestGraphqlPages(rawOut)) {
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
 * @param seam - Optional TTY seam override for testing.
 * @returns Production {@link WorkflowIoRuntime}.
 */
export function createBaseWorkflowRuntime(
  env: Record<string, string | undefined> = process.env,
  seam?: WorkflowRuntimeSeam,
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
    isStderrTty: seam?.isStderrTty ?? process.stderr.isTTY,
  };
}

/**
 * Formats an unknown thrown value into a readable message string.
 *
 * @param error - Unknown caught value.
 * @returns `error.message` for `Error` instances, otherwise `String(error)`.
 */
export function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Checks whether a string represents a positive base-10 integer (`>= 1`).
 *
 * @param value - Raw string to validate.
 * @returns True when `value` consists of digits and is at least `1`.
 */
export function isPositiveIntString(value: string): boolean {
  return /^[0-9]+$/.test(value) && Number(value) >= 1;
}

/**
 * Parses a subcommand name and checks for `-h` / `--help` flags.
 *
 * @param argv - CLI arguments excluding executable and script path.
 * @param getUsage - Usage string formatter for missing-command errors.
 * @returns Parsed subcommand, remaining arguments, and `help` flag.
 */
export function parseSubcommandHead(
  argv: readonly string[],
  getUsage: () => string,
): { cmd: string; rest: string[]; help: boolean } {
  const cmd = argv[0] ?? "";
  if (!cmd) {
    throw new Error(getUsage());
  }
  const rest = argv.slice(1);
  if (
    cmd === "-h" ||
    cmd === "--help" ||
    rest.includes("-h") ||
    rest.includes("--help")
  ) {
    return { cmd: "", rest: [], help: true };
  }
  return { cmd, rest, help: false };
}

/**
 * Parses a JSON string and returns it as a plain record, or `null` when not a record.
 *
 * @param raw - Raw JSON string.
 * @returns Parsed record object, or `null`.
 */
export function parseJsonRecord(raw: string): Record<string, unknown> | null {
  const parsed: unknown = JSON.parse(raw);
  return isRecord(parsed) ? parsed : null;
}

/**
 * Runs `gh <kind> view <number> --json <fields>` and returns the parsed JSON object.
 *
 * @param runtime - Workflow IO runtime.
 * @param kind - GitHub entity kind (`"issue"` or `"pr"`).
 * @param number - Issue or PR number.
 * @param fields - Comma-separated `--json` field list.
 * @returns Parsed JSON record.
 * @throws When `gh` fails or returns a non-object JSON payload.
 */
export async function execGhViewJson(
  runtime: Pick<WorkflowIoRuntime, "exec">,
  kind: "issue" | "pr",
  number: number,
  fields: string,
): Promise<Record<string, unknown>> {
  const raw = await execOrThrow(
    runtime,
    "gh",
    [kind, "view", String(number), "--json", fields],
    `gh ${kind} view #${number}`,
  );
  const parsed = parseJsonRecord(raw);
  if (!parsed) {
    throw new Error(`Unexpected JSON shape from gh ${kind} view.`);
  }
  return parsed;
}

/**
 * Parses CLI arguments, handles `--help`, and dispatches the workflow body.
 *
 * @param argv - CLI arguments excluding executable and script path.
 * @param runtime - Output runtime for usage and parse errors.
 * @param parseArgs - Argument parser returning options with a `help` flag.
 * @param getUsage - Usage string formatter for `--help`.
 * @param execute - Callback invoked with parsed options when `--help` is false.
 * @param optionsCfg - Optional execution guard settings.
 * @returns Exit code (`0` for `--help`, `2` on parse error, or `execute` result).
 */
export async function runWorkflowCli<TOptions extends { help: boolean }>(
  argv: readonly string[],
  runtime: Pick<WorkflowIoRuntime, "writeStdout" | "writeStderr">,
  parseArgs: (args: readonly string[]) => TOptions,
  getUsage: () => string,
  execute: (options: TOptions) => Promise<number>,
  optionsCfg?: { catchExecutionErrors?: boolean },
): Promise<number> {
  let options: TOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    runtime.writeStderr(formatErrorMessage(error));
    return 2;
  }

  if (options.help) {
    runtime.writeStdout(getUsage());
    return 0;
  }

  if (!optionsCfg?.catchExecutionErrors) {
    return execute(options);
  }

  try {
    return await execute(options);
  } catch (error) {
    runtime.writeStderr(formatErrorMessage(error));
    return 1;
  }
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
 * Reads a UTF-8 text file, returning `null` if it cannot be read.
 *
 * @param filePath - Path to read.
 * @returns File contents, or `null` when missing or unreadable.
 */
export function readOptionalTextFile(filePath: string): string | null {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * Filters issue/node records to open blockers returning `{ number, title }`.
 *
 * @param records - Raw issue or GraphQL node records.
 * @returns Open blocker summaries.
 */
export function extractOpenBlockerSummaries(
  records: readonly Record<string, unknown>[],
): Array<{ number: number; title: string }> {
  return records.flatMap((item) =>
    typeof item.number === "number" &&
    typeof item.title === "string" &&
    typeof item.state === "string" &&
    item.state.toLowerCase() === "open"
      ? [{ number: item.number, title: item.title }]
      : [],
  );
}

/**
 * Validates that exactly one body source (`--body` or `--body-file`) was supplied and inline body is non-empty.
 *
 * @param hasBody - Whether `--body` was passed.
 * @param hasFile - Whether `--body-file` was passed.
 * @param body - Inline body value when `hasBody` is true.
 * @param getUsage - Usage string formatter for errors.
 * @throws When both sources are set, neither is set, or inline body is empty or whitespace-only.
 */
export function assertBodyOrBodyFile(
  hasBody: boolean,
  hasFile: boolean,
  body: string,
  getUsage: () => string,
): void {
  if (hasBody && hasFile) {
    throw new Error("cannot pass both --body and --body-file");
  }
  if (!hasBody && !hasFile) {
    throw new Error(getUsage());
  }
  if (hasBody && !body.trim()) {
    throw new Error("invalid --body: must be non-empty");
  }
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
