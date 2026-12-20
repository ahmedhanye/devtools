import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { YAML } from "bun";
import {
  fetchIssueSnapshot,
  formatIssueSnapshotLines,
} from "../issue-helper/issue-helper";
import { runPrWait } from "../pr-wait/pr-wait";
import { updateProjectStatus } from "../project-status/project-status";
import { validatePrTitleHeader } from "../pr-title-validator/pr-title-validator.mjs";
import {
  countUnresolvedThreads,
  createBaseWorkflowRuntime,
  execOrThrow,
  isRecord,
  parseCheckRunRecords,
  parseJsonlChunks,
  runWorkflowCli,
  runWorkflowCliMain,
  type WorkflowCommandResult,
  type WorkflowIoRuntime,
} from "../workflow-runtime/workflow-runtime";

export type CommandResult = WorkflowCommandResult;

export interface PullRequestRuntime extends WorkflowIoRuntime {
  fileExists: (path: string) => boolean;
  readText: (path: string) => string;
  withTempFile: <T>(
    prefix: string,
    content: string,
    fn: (filePath: string) => Promise<T>,
  ) => Promise<T>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface StackLayerSpec {
  branch: string;
  title: string;
  bodyFile: string;
  labels: string[];
}

export type PullRequestCliOptions =
  | { command: "help"; help: true }
  | {
      command: "create";
      help: false;
      mode: "single" | "stack";
      base: string;
      title?: string;
      bodyFile?: string;
      labels: string[];
      layers: StackLayerSpec[];
      issue?: number;
      noProject: boolean;
      noAtomic: boolean;
      dryRun: boolean;
    }
  | {
      command: "context";
      help: false;
      base: string;
      issue?: number;
      json: boolean;
    }
  | {
      command: "update";
      help: false;
      prNumber: number;
      title?: string;
      bodyFile?: string;
      labels: string[];
      assignSelf: boolean;
      dryRun: boolean;
    }
  | { command: "stack-ready"; help: false; target?: number }
  | {
      command: "wait";
      help: false;
      prNumber?: number;
      timeoutSec: number;
      intervalSec: number;
      settleSec: number;
      commentWaitSec: number;
    };

export interface TitleValidationResult {
  valid: boolean;
  length: number;
  maxLength: number;
  errors: string[];
}

export interface DiffFileStat {
  path: string;
  additions: number;
  deletions: number;
}

const RELEASE_TYPES = new Set(["feat", "fix", "perf", "revert"]);

const NON_RUNTIME_PREFIXES = [
  ".agents/",
  ".github/",
  "docs/",
  "scripts/",
  "site/",
];
const NON_RUNTIME_EXACT = new Set([
  "README.md",
  "ARCHITECTURE.md",
  "CODING_STANDARDS.md",
  "CONTRIBUTING.md",
  "GLOSSARY.md",
  "REVIEW.md",
  "SECURITY.md",
  "TESTING.md",
  "CODE_OF_CONDUCT.md",
  "package.json",
  "bun.lock",
  "bunfig.toml",
  "mise.toml",
  ".gitleaks.toml",
]);

const CODERABBIT_BUILTIN_EXCLUDES = [
  "*.lock",
  "**/*.lock",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "**/dist/**",
  "**/.next/**",
  "**/*.min.js",
  "**/*.min.css",
  "**/*.map",
];

const CODERABBIT_MAX_SELECTED_FILES = 100;
const GITHUB_UI_MAX_FILES = 300;
const GITHUB_UI_MAX_LINES = 20_000;

/**
 * Creates the production runtime for the pull-request workflow CLI.
 *
 * @param env - Optional environment override.
 * @returns Production {@link PullRequestRuntime}.
 */
export function createDefaultRuntime(
  env: Record<string, string | undefined> = process.env,
): PullRequestRuntime {
  const base = createBaseWorkflowRuntime(env);
  return {
    exec: (cmd, args, opts) =>
      base.exec(cmd, args, {
        ...opts,
        env: {
          GH_STACK_NO_UPDATE_NOTIFIER: "1",
          ...opts?.env,
        },
      }),
    writeStdout: base.writeStdout,
    writeStderr: base.writeStderr,
    homeDir: base.homeDir,
    fileExists: (path) => existsSync(path),
    readText: (path) => readFileSync(path, "utf8"),
    withTempFile: async (prefix, content, fn) => {
      const dir = mkdtempSync(join(tmpdir(), prefix));
      const filePath = join(dir, "body.md");
      try {
        writeFileSync(filePath, content, "utf8");
        return await fn(filePath);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    now: () => Date.now(),
    sleep: (ms) => Bun.sleep(ms),
  };
}

/**
 * Formats CLI usage instructions for `bun run pr`.
 *
 * @returns Multi-line usage text.
 */
export function formatUsage(): string {
  return [
    "Usage: bun run pr <subcommand> [options]",
    "",
    "Subcommands:",
    "  create [--mode single|stack] [--base <ref>] [--title <t>] [--body-file <f>] [--labels <csv>]",
    "         [--layer <branch>|<title>|<body-file>|<labels-csv>]... [--issue <n>]",
    "         [--no-project] [--no-atomic] [--dry-run]",
    "  context [--base <ref>] [--issue <n>] [--json]",
    "  update <pr-number> [--title <t>] [--body-file <f>] [--labels <csv>] [--assign-self] [--dry-run]",
    "  stack-ready [pr-or-stack]",
    "  wait [pr-number] [--timeout <sec>] [--interval <sec>] [--settle <sec>] [--comment-wait <sec>]",
    "       Exits 0 (green), 1 (failed), or 3 (timed out); default timeout 1800s, settle 10s, interval 15s, comment-wait 120s, green-only 10s confirmation poll.",
    "",
    "Flags:",
    "  -h, --help   Show this help message",
  ].join("\n");
}

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseLayerSpec(raw: string): StackLayerSpec {
  const parts = raw.split("|");
  if (parts.length < 3 || parts.length > 4) {
    throw new Error(
      `Invalid --layer "${raw}". Expected "<branch>|<title>|<body-file>|<labels-csv>".`,
    );
  }
  const branch = (parts[0] ?? "").trim();
  const title = (parts[1] ?? "").trim();
  const bodyFile = (parts[2] ?? "").trim();
  const labels = splitCsv(parts[3] ?? "");
  if (!branch || !title || !bodyFile) {
    throw new Error(
      `Invalid --layer "${raw}". Branch, title, and body-file are required.`,
    );
  }
  return { branch, title, bodyFile, labels };
}

function parsePositiveInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
    throw new Error(`Invalid ${label}: "${raw}". Expected a positive integer.`);
  }
  return Number(raw);
}

function parseNonNegativeInt(raw: string, label: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(
      `Invalid ${label}: "${raw}". Expected a non-negative integer.`,
    );
  }
  return Number(raw);
}

function parseFlags(
  args: readonly string[],
  valueFlags: Record<string, (value: string) => void>,
  boolFlags: Record<string, () => void>,
  subcommand: string,
): void {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    const valueHandler = valueFlags[arg];
    if (valueHandler) {
      const val = args[i + 1];
      if (val === undefined || (val.startsWith("-") && !/^-\d+$/.test(val))) {
        throw new Error(`Missing value for ${arg}.`);
      }
      valueHandler(val);
      i++;
      continue;
    }
    const boolHandler = boolFlags[arg];
    if (boolHandler) {
      boolHandler();
      continue;
    }
    throw new Error(`Unknown ${subcommand} option: ${arg}`);
  }
}

function parseCreateArgs(args: readonly string[]): PullRequestCliOptions {
  const state: { mode: "single" | "stack" } = { mode: "single" };
  let base = "main";
  let title: string | undefined;
  let bodyFile: string | undefined;
  const labels: string[] = [];
  const layers: StackLayerSpec[] = [];
  let issue: number | undefined;
  let noProject = false;
  let noAtomic = false;
  let dryRun = false;

  parseFlags(
    args,
    {
      "--mode": (v) => {
        if (v !== "single" && v !== "stack") {
          throw new Error(
            `Invalid --mode "${v}". Expected "single" or "stack".`,
          );
        }
        state.mode = v;
      },
      "--base": (v) => {
        base = v;
      },
      "--title": (v) => {
        title = v;
      },
      "--body-file": (v) => {
        bodyFile = v;
      },
      "--labels": (v) => {
        labels.push(...splitCsv(v));
      },
      "--layer": (v) => {
        layers.push(parseLayerSpec(v));
      },
      "--issue": (v) => {
        issue = parsePositiveInt(v, "issue number");
      },
    },
    {
      "--no-project": () => {
        noProject = true;
      },
      "--no-atomic": () => {
        noAtomic = true;
      },
      "--dry-run": () => {
        dryRun = true;
      },
    },
    "create",
  );

  if (state.mode === "single" && (!title || !bodyFile)) {
    throw new Error("create --mode single requires --title and --body-file.");
  }
  if (state.mode === "stack" && layers.length < 2) {
    throw new Error(
      "create --mode stack requires at least two --layer specifications.",
    );
  }

  return {
    command: "create",
    help: false,
    mode: state.mode,
    base,
    title,
    bodyFile,
    labels,
    layers,
    issue,
    noProject,
    noAtomic,
    dryRun,
  };
}

function parseContextArgs(args: readonly string[]): PullRequestCliOptions {
  let base = "main";
  let issue: number | undefined;
  let json = false;

  parseFlags(
    args,
    {
      "--base": (v) => {
        base = v;
      },
      "--issue": (v) => {
        issue = parsePositiveInt(v, "issue number");
      },
    },
    {
      "--json": () => {
        json = true;
      },
    },
    "context",
  );

  return { command: "context", help: false, base, issue, json };
}

function parseUpdateArgs(args: readonly string[]): PullRequestCliOptions {
  const first = args[0];
  if (!first) {
    throw new Error("update requires <pr-number>.");
  }
  const prNumber = parsePositiveInt(first, "PR number");
  let title: string | undefined;
  let bodyFile: string | undefined;
  const labels: string[] = [];
  let assignSelf = false;
  let dryRun = false;

  parseFlags(
    args.slice(1),
    {
      "--title": (v) => {
        title = v;
      },
      "--body-file": (v) => {
        bodyFile = v;
      },
      "--labels": (v) => {
        labels.push(...splitCsv(v));
      },
    },
    {
      "--assign-self": () => {
        assignSelf = true;
      },
      "--dry-run": () => {
        dryRun = true;
      },
    },
    "update",
  );

  if (!title && !bodyFile && labels.length === 0 && !assignSelf) {
    throw new Error(
      "update requires at least one of --title, --body-file, --labels, or --assign-self.",
    );
  }

  return {
    command: "update",
    help: false,
    prNumber,
    title,
    bodyFile,
    labels,
    assignSelf,
    dryRun,
  };
}

function parseWaitArgs(args: readonly string[]): PullRequestCliOptions {
  let prNumber: number | undefined;
  let flagStart = 0;
  const first = args[0];
  if (first !== undefined && !first.startsWith("-")) {
    prNumber = parsePositiveInt(first, "PR number");
    flagStart = 1;
  }

  let timeoutSec = 1800;
  let intervalSec = 15;
  let settleSec = 10;
  let commentWaitSec = 120;

  parseFlags(
    args.slice(flagStart),
    {
      "--timeout": (v) => {
        timeoutSec = parsePositiveInt(v, "--timeout");
      },
      "--interval": (v) => {
        intervalSec = parsePositiveInt(v, "--interval");
      },
      "--settle": (v) => {
        settleSec = parseNonNegativeInt(v, "--settle");
      },
      "--comment-wait": (v) => {
        commentWaitSec = parseNonNegativeInt(v, "--comment-wait");
      },
    },
    {},
    "wait",
  );

  return {
    command: "wait",
    help: false,
    prNumber,
    timeoutSec,
    intervalSec,
    settleSec,
    commentWaitSec,
  };
}

/**
 * Parses `bun run pr` CLI arguments.
 *
 * @param argv - Raw argument vector excluding executable and script path.
 * @returns Parsed CLI options.
 */
export function parsePullRequestArgs(
  argv: readonly string[],
): PullRequestCliOptions {
  if (argv.length === 0 || argv.includes("-h") || argv.includes("--help")) {
    return { command: "help", help: true };
  }

  const subcommand = argv[0];
  const rest = argv.slice(1);

  if (subcommand === "create") return parseCreateArgs(rest);
  if (subcommand === "context") return parseContextArgs(rest);
  if (subcommand === "update") return parseUpdateArgs(rest);
  if (subcommand === "stack-ready") {
    if (rest.length > 1) {
      throw new Error(
        "stack-ready accepts at most one [pr-or-stack] argument.",
      );
    }
    const target =
      rest[0] !== undefined
        ? parsePositiveInt(rest[0], "pr-or-stack")
        : undefined;
    return { command: "stack-ready", help: false, target };
  }
  if (subcommand === "wait") return parseWaitArgs(rest);

  throw new Error(
    `Unknown subcommand "${subcommand}". Run with --help for usage.`,
  );
}

/**
 * Checks whether all changed paths are non-runtime files per `.coderabbit.yaml` release-safety rules.
 *
 * @param paths - Changed repository-relative file paths.
 * @returns True when every path is non-runtime.
 */
export function areAllPathsNonRuntime(paths: readonly string[]): boolean {
  if (paths.length === 0) return false;
  return paths.every(
    (p) =>
      NON_RUNTIME_EXACT.has(p) ||
      NON_RUNTIME_PREFIXES.some((prefix) => p.startsWith(prefix)),
  );
}

/**
 * Validates a PR title against the shared validator (`scripts/workflow/pr-title-validator/pr-title-validator.mjs`) and release-safety rules.
 *
 * @param rawTitle - Candidate PR title.
 * @param options - Optional PR number, author login, and changed paths for release-safety checks.
 * @returns Validation result with errors.
 */
export function validatePrTitle(
  rawTitle: string,
  options?: {
    prNumber?: number;
    author?: string;
    changedPaths?: readonly string[];
  },
): TitleValidationResult {
  const header = validatePrTitleHeader(rawTitle, {
    prNumber: options?.prNumber,
    author: options?.author,
  });
  const errors = [...header.errors];

  if (
    header.type &&
    options?.changedPaths &&
    RELEASE_TYPES.has(header.type) &&
    areAllPathsNonRuntime(options.changedPaths)
  ) {
    errors.push(
      `Release-triggering type "${header.type}" cannot be used when all changed files are non-runtime (docs, site, .agents, scripts, .github).`,
    );
  }

  return {
    valid: errors.length === 0,
    length: header.length,
    maxLength: header.maxLength,
    errors,
  };
}

/**
 * Parses `git diff --numstat` output into per-file line counts.
 *
 * @param stdout - Raw `git diff --numstat` stdout.
 * @returns Parsed diff stats per file.
 */
export function parseNumstat(stdout: string): DiffFileStat[] {
  return stdout
    .split("\n")
    .map((line) => line.trim().split("\t"))
    .filter((parts) => parts.length >= 3)
    .map((parts) => {
      const add = parts[0] === "-" ? 0 : Number(parts[0]);
      const del = parts[1] === "-" ? 0 : Number(parts[1]);
      return {
        path: parts.slice(2).join("\t"),
        additions: Number.isFinite(add) ? add : 0,
        deletions: Number.isFinite(del) ? del : 0,
      };
    });
}

/**
 * Extracts `reviews.path_filters` strings from `.coderabbit.yaml` content.
 *
 * @param yamlContent - Raw `.coderabbit.yaml` text.
 * @returns Array of path filter patterns.
 */
export function parseCodeRabbitPathFilters(yamlContent: string): string[] {
  const parsed: unknown = YAML.parse(yamlContent);
  if (!isRecord(parsed) || !isRecord(parsed.reviews)) return [];
  const filters = parsed.reviews.path_filters;
  if (!Array.isArray(filters)) return [];
  return filters.filter((entry): entry is string => typeof entry === "string");
}

function matchesGlob(pattern: string, filePath: string): boolean {
  return new Bun.Glob(pattern).match(filePath);
}

/**
 * Counts files selected by CodeRabbit after built-in and `.coderabbit.yaml` exclusions.
 *
 * @param paths - Changed repository-relative paths.
 * @param pathFilters - Configured `reviews.path_filters` patterns.
 * @returns Number of files sent to CodeRabbit for review.
 */
export function countCodeRabbitSelectedFiles(
  paths: readonly string[],
  pathFilters: readonly string[],
): number {
  const includePatterns = pathFilters.filter((p) => !p.startsWith("!"));
  const excludePatterns = [
    ...CODERABBIT_BUILTIN_EXCLUDES,
    ...pathFilters.filter((p) => p.startsWith("!")).map((p) => p.slice(1)),
  ];

  let count = 0;
  for (const filePath of paths) {
    if (
      includePatterns.length > 0 &&
      !includePatterns.some((pat) => matchesGlob(pat, filePath))
    ) {
      continue;
    }
    if (excludePatterns.some((pat) => matchesGlob(pat, filePath))) {
      continue;
    }
    count++;
  }
  return count;
}

const ISSUE_REF_KEYWORD_PATTERN =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|part\s+of)\s+#([1-9]\d*)\b/i;
const BRANCH_ISSUE_PREFIX_PATTERN = /^([1-9]\d*)-/;

/**
 * Resolves the tracking issue number from an explicit override, PR body keyword, or branch prefix.
 *
 * @param input - Explicit `--issue` override, PR body text, and current branch name.
 * @returns Detected positive issue number, or `undefined` when none matches.
 */
export function detectIssueNumber(input: {
  explicitIssue?: number;
  body?: string;
  branch?: string;
}): number | undefined {
  if (input.explicitIssue !== undefined) return input.explicitIssue;
  const bodyMatch = input.body
    ? ISSUE_REF_KEYWORD_PATTERN.exec(input.body)
    : null;
  if (bodyMatch?.[1]) return Number(bodyMatch[1]);
  const branchMatch = input.branch
    ? BRANCH_ISSUE_PREFIX_PATTERN.exec(input.branch)
    : null;
  if (branchMatch?.[1]) return Number(branchMatch[1]);
  return undefined;
}

/**
 * Extracts ordered PR numbers from `gh stack view --json` output.
 *
 * @param rawJson - Raw JSON stdout from `gh stack view --json`.
 * @returns Ordered PR numbers from bottom to top.
 */
export function extractStackPrNumbers(rawJson: string): number[] {
  const parsed: unknown = JSON.parse(rawJson);
  if (!isRecord(parsed)) return [];
  const list = parsed.branches ?? parsed.layers ?? parsed.prs ?? [];
  if (!Array.isArray(list)) return [];

  const numbers: number[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    const nested = entry.pr ?? entry.pullRequest;
    const candidate =
      (isRecord(nested) ? nested.number : undefined) ??
      entry.prNumber ??
      entry.number;
    if (
      typeof candidate === "number" &&
      Number.isInteger(candidate) &&
      candidate > 0
    ) {
      numbers.push(candidate);
    }
  }
  return numbers;
}

function normalizeBaseRef(base: string): {
  baseBranch: string;
  baseRef: string;
} {
  return {
    baseBranch: base.replace(/^origin\//, ""),
    baseRef: base.includes("/") ? base : `origin/${base}`,
  };
}

function readCommandLines(res: CommandResult, trimAll: boolean): string[] {
  if (res.exitCode !== 0) return [];
  return res.stdout
    .split("\n")
    .map((line) => (trimAll ? line.trim() : line.trimEnd()))
    .filter((line) => line.length > 0);
}

async function collectGitDiffSummary(
  runtime: PullRequestRuntime,
  baseRef: string,
): Promise<{
  statusLines: string[];
  cleanWorkingTree: boolean;
  branch: string;
  changedPaths: string[];
  totalFiles: number;
  totalLines: number;
  codeRabbitSelectedFiles: number;
}> {
  const [statusRes, branchRes, numstatRes] = await Promise.all([
    runtime.exec("git", ["status", "--short"]),
    runtime.exec("git", ["branch", "--show-current"]),
    runtime.exec("git", ["diff", "--numstat", `${baseRef}...HEAD`]),
  ]);

  const statusLines = readCommandLines(statusRes, false);
  const branch = branchRes.stdout.trim();
  if (numstatRes.exitCode !== 0) {
    throw new Error(
      `Failed to diff ${baseRef}...HEAD: ${numstatRes.stderr.trim() || `exit ${numstatRes.exitCode}`}`,
    );
  }
  const stats = parseNumstat(numstatRes.stdout);
  const changedPaths = stats.map((s) => s.path);
  const totalFiles = stats.length;
  const totalLines = stats.reduce(
    (sum, s) => sum + s.additions + s.deletions,
    0,
  );

  const pathFilters = runtime.fileExists(".coderabbit.yaml")
    ? parseCodeRabbitPathFilters(runtime.readText(".coderabbit.yaml"))
    : [];
  const codeRabbitSelectedFiles = countCodeRabbitSelectedFiles(
    changedPaths,
    pathFilters,
  );

  return {
    statusLines,
    cleanWorkingTree: statusRes.exitCode === 0 && statusLines.length === 0,
    branch,
    changedPaths,
    totalFiles,
    totalLines,
    codeRabbitSelectedFiles,
  };
}

function collectLimitWarnings(summary: {
  totalFiles: number;
  totalLines: number;
  codeRabbitSelectedFiles: number;
}): string[] {
  const warnings: string[] = [];
  if (summary.codeRabbitSelectedFiles > CODERABBIT_MAX_SELECTED_FILES) {
    warnings.push(
      `CodeRabbit-selected files (${summary.codeRabbitSelectedFiles}) exceed the ${CODERABBIT_MAX_SELECTED_FILES}-file OSS limit; CodeRabbit may skip automated review.`,
    );
  }
  if (
    summary.totalFiles > GITHUB_UI_MAX_FILES ||
    summary.totalLines > GITHUB_UI_MAX_LINES
  ) {
    warnings.push(
      `Diff size (${summary.totalFiles} files, ${summary.totalLines} lines) exceeds GitHub UI limits (${GITHUB_UI_MAX_FILES} files / ${GITHUB_UI_MAX_LINES} lines); diffs may truncate in the browser.`,
    );
  }
  return warnings;
}

async function runCreatePreflight(
  runtime: PullRequestRuntime,
  baseRef: string,
  dryRun: boolean,
): Promise<{
  branch: string;
  changedPaths: string[];
  totalFiles: number;
  totalLines: number;
  codeRabbitSelectedFiles: number;
}> {
  const summary = await collectGitDiffSummary(runtime, baseRef);

  for (const warning of collectLimitWarnings(summary)) {
    runtime.writeStdout(`WARNING: ${warning}`);
  }
  if (!summary.cleanWorkingTree) {
    if (dryRun) {
      runtime.writeStdout("WARNING: Working tree has uncommitted changes.");
    } else {
      throw new Error(
        "Working tree has uncommitted changes. Commit or stash them before creating a PR.",
      );
    }
  }

  return summary;
}

function parseOpenPrList(rawStdout: string): Record<string, unknown> | null {
  if (!rawStdout.trim()) return null;
  const parsed: unknown = JSON.parse(rawStdout);
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  return isRecord(parsed[0]) ? parsed[0] : null;
}

async function runContext(
  runtime: PullRequestRuntime,
  options: Extract<PullRequestCliOptions, { command: "context" }>,
): Promise<number> {
  const { baseRef } = normalizeBaseRef(options.base);
  const [summary, logRes, stackRes] = await Promise.all([
    collectGitDiffSummary(runtime, baseRef),
    runtime.exec("git", ["log", "--oneline", `${baseRef}..HEAD`]),
    runtime.exec("gh", ["stack", "view", "--json"]),
  ]);

  const commits = readCommandLines(logRes, true);

  const prRes = summary.branch
    ? await runtime.exec("gh", [
        "pr",
        "list",
        "--head",
        summary.branch,
        "--state",
        "open",
        "--json",
        "number,title,state,url,headRefName,baseRefName",
      ])
    : { exitCode: 1, stdout: "", stderr: "" };
  const openPr = prRes.exitCode === 0 ? parseOpenPrList(prRes.stdout) : null;
  const stackPrNumbers =
    stackRes.exitCode === 0 && stackRes.stdout.trim()
      ? extractStackPrNumbers(stackRes.stdout)
      : [];

  const detectedIssue = detectIssueNumber({
    explicitIssue: options.issue,
    branch: summary.branch,
  });
  const issueResult =
    detectedIssue !== undefined
      ? await fetchIssueSnapshot(runtime, detectedIssue)
      : null;

  const warnings = collectLimitWarnings(summary);

  if (options.json) {
    runtime.writeStdout(
      JSON.stringify(
        {
          branch: summary.branch,
          base: baseRef,
          clean: summary.cleanWorkingTree,
          statusLines: summary.statusLines,
          commits,
          diff: {
            totalFiles: summary.totalFiles,
            totalLines: summary.totalLines,
            codeRabbitSelectedFiles: summary.codeRabbitSelectedFiles,
            changedPaths: summary.changedPaths,
            warnings,
          },
          openPr,
          stackPrNumbers,
          issue: issueResult?.snapshot ?? null,
        },
        null,
        2,
      ),
    );
    return issueResult?.failed ? 1 : 0;
  }

  runtime.writeStdout(`Branch: ${summary.branch} (base: ${baseRef})`);
  runtime.writeStdout(
    summary.cleanWorkingTree
      ? "Status: clean"
      : `Status: dirty (${summary.statusLines.length} ${summary.statusLines.length === 1 ? "entry" : "entries"})\n${summary.statusLines.map((l) => `  ${l}`).join("\n")}`,
  );
  runtime.writeStdout(
    `Commits (${commits.length}):\n${commits.map((c) => `  - ${c}`).join("\n") || "  (none)"}`,
  );
  runtime.writeStdout(
    `Diff: ${summary.totalFiles} files, ${summary.totalLines} lines (${summary.codeRabbitSelectedFiles} CodeRabbit-selected)`,
  );
  for (const warning of warnings) {
    runtime.writeStdout(`WARNING: ${warning}`);
  }
  runtime.writeStdout(
    openPr &&
      typeof openPr.number === "number" &&
      typeof openPr.state === "string" &&
      typeof openPr.title === "string"
      ? `Open PR: #${openPr.number} [${openPr.state}] ${openPr.title} (${typeof openPr.url === "string" ? openPr.url : ""})`
      : "Open PR: none",
  );
  runtime.writeStdout(
    stackPrNumbers.length > 0
      ? `Stack PRs: ${stackPrNumbers.map((n) => `#${n}`).join(" -> ")}`
      : "Stack PRs: none",
  );
  if (issueResult) {
    for (const line of formatIssueSnapshotLines(issueResult.snapshot)) {
      runtime.writeStdout(line);
    }
  } else {
    runtime.writeStdout("Linked issue: none");
  }
  return issueResult?.failed ? 1 : 0;
}

async function runVerifyStep(
  runtime: PullRequestRuntime,
  steps: ReadonlyArray<{ label: string; cmd: string; args: string[] }>,
  index: number,
  base: string,
): Promise<number> {
  const step = steps[index];
  if (!step) {
    runtime.writeStdout(
      "All unconditional CI-parity verification checks passed.",
    );
    return 0;
  }

  runtime.writeStdout(`Running ${step.label} (BASE_REF=${base})...`);
  const res = await runtime.exec(step.cmd, step.args, {
    env: { BASE_REF: base },
  });
  if (res.stdout.trim()) runtime.writeStdout(res.stdout.trim());
  if (res.exitCode !== 0) {
    if (res.stderr.trim()) runtime.writeStderr(res.stderr.trim());
    runtime.writeStderr(`${step.label} failed with exit code ${res.exitCode}.`);
    return res.exitCode;
  }

  return runVerifyStep(runtime, steps, index + 1, base);
}

async function runVerify(
  runtime: PullRequestRuntime,
  base: string,
): Promise<number> {
  return runVerifyStep(
    runtime,
    [
      {
        label: "bun run verify:check",
        cmd: "bun",
        args: ["run", "verify:check"],
      },
      {
        label: "bun run lint:workflows",
        cmd: "bun",
        args: ["run", "lint:workflows"],
      },
      { label: "bun run audit", cmd: "bun", args: ["run", "audit"] },
    ],
    0,
    base,
  );
}

async function runGhApiOrDryRun(
  runtime: PullRequestRuntime,
  dryRun: boolean,
  args: readonly string[],
  label: string,
  successMessage: string,
): Promise<void> {
  if (dryRun) {
    runtime.writeStdout(`[dry-run] gh api ${args.join(" ")}`);
    return;
  }
  await execOrThrow(runtime, "gh", ["api", ...args], label);
  runtime.writeStdout(successMessage);
}

async function patchPullRequestMetadata(
  runtime: PullRequestRuntime,
  options: {
    prNumber: number;
    title?: string;
    bodyFile?: string;
    labels: readonly string[];
    assignSelf: boolean;
    dryRun: boolean;
  },
): Promise<void> {
  if (options.title !== undefined) {
    const validation = validatePrTitle(options.title, {
      prNumber: options.prNumber,
    });
    if (!validation.valid) {
      throw new Error(validation.errors.join(" "));
    }
  }
  if (options.bodyFile && !runtime.fileExists(options.bodyFile)) {
    throw new Error(`Unreadable body file: ${options.bodyFile}`);
  }

  if (options.title !== undefined || options.bodyFile !== undefined) {
    const args = [
      "--method",
      "PATCH",
      `repos/{owner}/{repo}/pulls/${options.prNumber}`,
    ];
    if (options.title !== undefined) args.push("-f", `title=${options.title}`);
    if (options.bodyFile !== undefined)
      args.push("-F", `body=@${options.bodyFile}`);
    await runGhApiOrDryRun(
      runtime,
      options.dryRun,
      args,
      `Patch PR #${options.prNumber}`,
      `Patched PR #${options.prNumber} title/body`,
    );
  }

  if (options.labels.length > 0) {
    const args = [
      "--method",
      "POST",
      `repos/{owner}/{repo}/issues/${options.prNumber}/labels`,
      ...options.labels.flatMap((label) => ["-f", `labels[]=${label}`]),
    ];
    await runGhApiOrDryRun(
      runtime,
      options.dryRun,
      args,
      `Label PR #${options.prNumber}`,
      `Added labels to PR #${options.prNumber}: ${options.labels.join(", ")}`,
    );
  }

  if (options.assignSelf) {
    const login = options.dryRun
      ? "<self>"
      : (
          await execOrThrow(
            runtime,
            "gh",
            ["api", "user", "--jq", ".login"],
            "Resolve gh login",
          )
        ).trim();
    await runGhApiOrDryRun(
      runtime,
      options.dryRun,
      [
        "--method",
        "POST",
        `repos/{owner}/{repo}/issues/${options.prNumber}/assignees`,
        "-f",
        `assignees[]=${login}`,
      ],
      `Assign PR #${options.prNumber}`,
      `Assigned @${login} to PR #${options.prNumber}`,
    );
  }
}

async function syncIssueAndProject(
  runtime: PullRequestRuntime,
  options: {
    issue: number;
    noProject: boolean;
    dryRun: boolean;
  },
): Promise<void> {
  if (!options.noProject) {
    const result = await updateProjectStatus(runtime, {
      issueNumber: options.issue,
      status: "In Review",
      withParent: false,
      dryRun: options.dryRun,
    });
    for (const line of result.lines) {
      runtime.writeStdout(line);
    }
  }
}

async function runCreate(
  runtime: PullRequestRuntime,
  options: Extract<PullRequestCliOptions, { command: "create" }>,
): Promise<number> {
  const { baseBranch, baseRef } = normalizeBaseRef(options.base);
  const preflight = await runCreatePreflight(runtime, baseRef, options.dryRun);

  if (options.mode === "single") {
    const title = options.title ?? "";
    const bodyFile = options.bodyFile ?? "";
    const titleCheck = validatePrTitle(title, {
      changedPaths: preflight.changedPaths,
    });
    if (!titleCheck.valid) {
      throw new Error(titleCheck.errors.join(" "));
    }
    if (!runtime.fileExists(bodyFile)) {
      throw new Error(`Unreadable body file: ${bodyFile}`);
    }
    const resolvedIssue = detectIssueNumber({
      explicitIssue: options.issue,
      body: runtime.readText(bodyFile),
      branch: preflight.branch,
    });

    runtime.writeStdout(
      `Diff: ${preflight.totalFiles} files, ${preflight.totalLines} lines (${preflight.codeRabbitSelectedFiles} CodeRabbit-selected)`,
    );

    if (options.dryRun) {
      runtime.writeStdout(`[dry-run] git push -u origin ${preflight.branch}`);
      runtime.writeStdout(
        `[dry-run] gh pr create --base ${baseBranch} --head ${preflight.branch} --title "${title}"`,
      );
      if (resolvedIssue) {
        await syncIssueAndProject(runtime, {
          issue: resolvedIssue,
          noProject: options.noProject,
          dryRun: true,
        });
      }
      return 0;
    }

    const verifyCode = await runVerify(runtime, baseRef);
    if (verifyCode !== 0) return verifyCode;

    await execOrThrow(
      runtime,
      "git",
      ["push", "-u", "origin", preflight.branch],
      "Push branch",
      { env: { BASE_REF: baseRef } },
    );
    const createArgs = [
      "pr",
      "create",
      "--base",
      baseBranch,
      "--head",
      preflight.branch,
      "--assignee",
      "@me",
      "--title",
      title,
      "--body-file",
      bodyFile,
      ...options.labels.flatMap((label) => ["--label", label]),
    ];
    const prUrl = (
      await execOrThrow(runtime, "gh", createArgs, "Create pull request")
    ).trim();
    runtime.writeStdout(prUrl);

    const numMatch = /\/pull\/(\d+)/.exec(prUrl);
    const prNum = numMatch ? Number(numMatch[1]) : 0;
    if (resolvedIssue && prNum > 0) {
      await syncIssueAndProject(runtime, {
        issue: resolvedIssue,
        noProject: options.noProject,
        dryRun: false,
      });
    }
    return 0;
  }

  if (options.layers.length > 3) {
    runtime.writeStdout(
      `WARNING: Stack has ${options.layers.length} layers; keep dependent stacks to 2-3 layers max.`,
    );
  }
  await Promise.all(
    options.layers.map(async (layer, i) => {
      const prevLayer = i > 0 ? options.layers[i - 1] : undefined;
      const layerBaseRef = prevLayer ? prevLayer.branch : baseRef;
      const diffRes = await runtime.exec("git", [
        "diff",
        "--numstat",
        `${layerBaseRef}...${layer.branch}`,
      ]);
      if (diffRes.exitCode !== 0) {
        throw new Error(
          `Failed to diff ${layerBaseRef}...${layer.branch}: ${diffRes.stderr.trim() || `exit ${diffRes.exitCode}`}`,
        );
      }
      const layerChangedPaths = parseNumstat(diffRes.stdout).map((s) => s.path);
      const check = validatePrTitle(layer.title, {
        changedPaths: layerChangedPaths,
      });
      if (!check.valid) {
        throw new Error(
          `Layer "${layer.branch}" invalid title: ${check.errors.join(" ")}`,
        );
      }
      if (!runtime.fileExists(layer.bodyFile)) {
        throw new Error(
          `Unreadable body file for ${layer.branch}: ${layer.bodyFile}`,
        );
      }
    }),
  );

  runtime.writeStdout(
    `Diff: ${preflight.totalFiles} files, ${preflight.totalLines} lines (${preflight.codeRabbitSelectedFiles} CodeRabbit-selected)`,
  );

  const branchNames = options.layers.map((l) => l.branch);
  if (options.dryRun) {
    runtime.writeStdout(
      `[dry-run] gh stack init --base ${baseBranch} ${branchNames.join(" ")}`,
    );
    runtime.writeStdout(
      "[dry-run] gh stack submit --auto -> patch layers -> gh stack submit --auto --open",
    );
    return 0;
  }

  const topLayer = options.layers[options.layers.length - 1];
  if (topLayer && preflight.branch !== topLayer.branch) {
    throw new Error(
      `Stack creation must run from the top layer branch "${topLayer.branch}" (current branch: "${preflight.branch || "(detached)"}").`,
    );
  }

  const verifyCode = await runVerify(runtime, baseRef);
  if (verifyCode !== 0) return verifyCode;

  await execOrThrow(
    runtime,
    "gh",
    ["stack", "init", "--base", baseBranch, ...branchNames],
    "Initialize gh stack",
  );
  const submitBase = [
    "stack",
    "submit",
    "--auto",
    ...(options.noAtomic ? ["--no-atomic"] : []),
  ];
  await execOrThrow(runtime, "gh", submitBase, "Submit draft stack", {
    env: { BASE_REF: baseRef },
  });

  const viewJson = await execOrThrow(
    runtime,
    "gh",
    ["stack", "view", "--json"],
    "Inspect submitted stack PRs",
  );
  const prNumbers = extractStackPrNumbers(viewJson);
  if (prNumbers.length !== options.layers.length) {
    throw new Error(
      `Expected ${options.layers.length} stack PRs, found ${prNumbers.length}.`,
    );
  }

  const createdPrs = options.layers.map((layer, idx) => ({
    number: prNumbers[idx] ?? 0,
    title: layer.title,
    bodyFile: layer.bodyFile,
    labels: layer.labels,
  }));

  await Promise.all(
    createdPrs.map((pr) =>
      patchPullRequestMetadata(runtime, {
        prNumber: pr.number,
        title: pr.title,
        bodyFile: pr.bodyFile,
        labels: pr.labels,
        assignSelf: true,
        dryRun: false,
      }),
    ),
  );

  await execOrThrow(
    runtime,
    "gh",
    [...submitBase, "--open"],
    "Open stack PRs",
    {
      env: { BASE_REF: baseRef },
    },
  );
  await execOrThrow(runtime, "git", ["fetch", "origin"], "Fetch origin refs");
  await Promise.all(
    branchNames.map((branch) =>
      execOrThrow(
        runtime,
        "git",
        ["branch", `--set-upstream-to=origin/${branch}`, branch],
        `Sync upstream for ${branch}`,
      ),
    ),
  );

  const topLayerBodyFile = topLayer?.bodyFile;
  const resolvedStackIssue = detectIssueNumber({
    explicitIssue: options.issue,
    body: topLayerBodyFile ? runtime.readText(topLayerBodyFile) : undefined,
    branch: preflight.branch,
  });
  if (resolvedStackIssue) {
    await syncIssueAndProject(runtime, {
      issue: resolvedStackIssue,
      noProject: options.noProject,
      dryRun: false,
    });
  }

  for (const pr of createdPrs) {
    runtime.writeStdout(`Opened stack PR #${pr.number}: ${pr.title}`);
  }
  return 0;
}

function summarizeCheckRuns(rawOut: string): string {
  const runs = parseCheckRunRecords(rawOut).map((run) => ({
    status: typeof run.status === "string" ? run.status : undefined,
    conclusion: typeof run.conclusion === "string" ? run.conclusion : null,
  }));
  if (runs.length === 0) return "none";
  const pending = runs.filter((r) => r.status !== "completed").length;
  const failed = runs.filter(
    (r) =>
      r.status === "completed" &&
      r.conclusion !== "success" &&
      r.conclusion !== "neutral" &&
      r.conclusion !== "skipped",
  ).length;
  return `${pending}p/${failed}f`;
}

async function runStackReady(
  runtime: PullRequestRuntime,
  target?: number,
): Promise<number> {
  const stackJson = await execOrThrow(
    runtime,
    "gh",
    ["stack", "view", "--json"],
    "Read current stack",
  );
  const layerPrs = extractStackPrNumbers(stackJson);
  if (layerPrs.length === 0) {
    throw new Error("No pull requests found in current stack.");
  }

  let stopPr: number | undefined;
  if (target !== undefined) {
    const stacksRaw = await execOrThrow(
      runtime,
      "gh",
      ["api", "--paginate", "repos/{owner}/{repo}/stacks"],
      "List repository stacks",
    );
    const stacks = parseJsonlChunks(stacksRaw).flatMap((parsed) =>
      Array.isArray(parsed) ? parsed : [],
    );

    const currentStack = stacks.find(
      (entry) =>
        isRecord(entry) &&
        entry.open === true &&
        Array.isArray(entry.pull_requests) &&
        entry.pull_requests.some(
          (p) =>
            isRecord(p) &&
            typeof p.number === "number" &&
            layerPrs.includes(p.number),
        ),
    );
    const currentStackNum =
      isRecord(currentStack) && typeof currentStack.number === "number"
        ? currentStack.number
        : undefined;

    const collides = stacks.some(
      (entry) =>
        isRecord(entry) &&
        entry.open === true &&
        entry.number === target &&
        entry.number !== currentStackNum,
    );
    if (collides) {
      throw new Error(
        `COLLISION WARNING: ${target} matches another active stack number! Verify target stack before running gh stack merge --yes.`,
      );
    }

    if (currentStackNum !== target) {
      if (!layerPrs.includes(target)) {
        throw new Error(
          `Target ${target} is not in the current stack (PRs: ${layerPrs.join(" ")}).`,
        );
      }
      stopPr = target;
    }
  }

  const stopIndex = stopPr !== undefined ? layerPrs.indexOf(stopPr) : -1;
  const targetPrs =
    stopIndex >= 0 ? layerPrs.slice(0, stopIndex + 1) : layerPrs;

  const prRows = await Promise.all(
    targetPrs.map(async (pr) => {
      const prRaw = await execOrThrow(
        runtime,
        "gh",
        [
          "pr",
          "view",
          String(pr),
          "--json",
          "number,title,headRefOid,reviewDecision,state",
        ],
        `Inspect PR #${pr}`,
      );
      const prInfo: unknown = JSON.parse(prRaw);
      if (!isRecord(prInfo)) return null;
      const state = typeof prInfo.state === "string" ? prInfo.state : "";
      if (state === "MERGED") return null;

      const sha =
        typeof prInfo.headRefOid === "string" ? prInfo.headRefOid : "";
      const decision =
        typeof prInfo.reviewDecision === "string" && prInfo.reviewDecision
          ? prInfo.reviewDecision
          : "NONE";
      const prTitle = typeof prInfo.title === "string" ? prInfo.title : "";

      const [unresolvedOut, checksRaw] = await Promise.all([
        execOrThrow(
          runtime,
          "gh",
          [
            "api",
            "graphql",
            "--paginate",
            "-F",
            "owner={owner}",
            "-F",
            "repo={repo}",
            "-F",
            `pr=${pr}`,
            "-f",
            "query=query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) { repository(owner: $owner, name: $repo) { pullRequest(number: $pr) { reviewThreads(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor } nodes { isResolved } } } } }",
          ],
          `Query review threads for PR #${pr}`,
        ),
        execOrThrow(
          runtime,
          "gh",
          [
            "api",
            "--paginate",
            `repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=100`,
          ],
          `Query check-runs for PR #${pr}`,
        ),
      ]);

      const unresolved = countUnresolvedThreads(unresolvedOut);
      const checksSummary = summarizeCheckRuns(checksRaw);
      return { pr, state, decision, unresolved, checksSummary, prTitle };
    }),
  );

  let ready = 0;
  runtime.writeStdout(
    "PR    | Review           | Unresolved | Checks       | Title",
  );
  for (const row of prRows) {
    if (!row) continue;
    runtime.writeStdout(
      `#${String(row.pr).padEnd(4)} | ${row.decision.padEnd(16)} | ${String(row.unresolved).padEnd(10)} | ${row.checksSummary.padEnd(12)} | ${row.prTitle}`,
    );
    if (
      row.state !== "OPEN" ||
      row.decision !== "APPROVED" ||
      row.unresolved > 0 ||
      row.checksSummary !== "0p/0f"
    ) {
      ready = 1;
    }
  }

  return ready;
}

/**
 * Executes the pull-request workflow CLI with injected runtime dependencies.
 *
 * @param argv - CLI argument vector.
 * @param runtime - Runtime IO and filesystem dependencies.
 * @returns Process exit code.
 */
export async function runPullRequestCli(
  argv: readonly string[],
  runtime: PullRequestRuntime = createDefaultRuntime(),
): Promise<number> {
  return runWorkflowCli(
    argv,
    runtime,
    parsePullRequestArgs,
    formatUsage,
    async (options) => {
      try {
        if (options.command === "create") {
          return await runCreate(runtime, options);
        }
        if (options.command === "context") {
          return await runContext(runtime, options);
        }
        if (options.command === "update") {
          await patchPullRequestMetadata(runtime, options);
          return 0;
        }
        if (options.command === "wait") {
          return await runPrWait(runtime, options);
        }
        return options.command === "stack-ready"
          ? await runStackReady(runtime, options.target)
          : 0;
      } catch (error) {
        runtime.writeStderr(
          error instanceof Error ? error.message : String(error),
        );
        return 1;
      }
    },
  );
}

void runWorkflowCliMain(
  import.meta.main,
  runPullRequestCli,
  createDefaultRuntime,
);
