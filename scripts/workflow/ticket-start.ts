import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { extractGithubNwo, parseWorktreePorcelain } from "./branch-cleanup";
import {
  createBaseWorkflowRuntime,
  runWorkflowCli,
  runWorkflowCliMain,
  type WorkflowCommandResult,
  type WorkflowIoRuntime,
} from "./workflow-runtime";

export interface TicketStartCliOptions {
  issueInput: string;
  dryRun: boolean;
  noProject: boolean;
  help: boolean;
}

export interface ParsedIssueReference {
  number: number;
  nwo: string | null;
}

export type CommandResult = WorkflowCommandResult;

export interface TicketStartRuntime extends WorkflowIoRuntime {
  pathExists: (targetPath: string) => boolean;
  mkdir: (dirPath: string) => void;
  canonicalPath: (dirPath: string) => string;
}

interface IssueView {
  number: number;
  title: string;
  state: string;
  url: string;
  labels: string[];
}

interface BlockerRecord {
  number: number;
  title: string;
  state: string;
}

interface SubIssueRecord {
  number: number;
  state: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBlockerRecord(value: unknown): value is BlockerRecord {
  return (
    isRecord(value) &&
    typeof value.number === "number" &&
    typeof value.title === "string" &&
    typeof value.state === "string"
  );
}

function isSubIssueRecord(value: unknown): value is SubIssueRecord {
  return (
    isRecord(value) &&
    typeof value.number === "number" &&
    typeof value.state === "string"
  );
}

function parseIssueView(raw: string): IssueView {
  const parsed: unknown = JSON.parse(raw);
  if (
    !isRecord(parsed) ||
    typeof parsed.number !== "number" ||
    typeof parsed.title !== "string" ||
    typeof parsed.state !== "string" ||
    typeof parsed.url !== "string"
  ) {
    throw new Error("Unexpected JSON shape from gh issue view.");
  }

  const labels: string[] = [];
  if (Array.isArray(parsed.labels)) {
    for (const label of parsed.labels) {
      if (isRecord(label) && typeof label.name === "string") {
        labels.push(label.name);
      }
    }
  }

  return {
    number: parsed.number,
    title: parsed.title,
    state: parsed.state,
    url: parsed.url,
    labels,
  };
}

async function execOrThrow(
  runtime: TicketStartRuntime,
  command: string,
  args: readonly string[],
  label: string,
  options?: { cwd?: string },
): Promise<string> {
  const res = await runtime.exec(command, args, options);
  if (res.exitCode !== 0) {
    throw new Error(
      `${label} failed: ${res.stderr.trim() || res.stdout.trim()}`,
    );
  }
  return res.stdout;
}

async function verifyPrimaryClone(
  runtime: TicketStartRuntime,
): Promise<string> {
  const showToplevel = (
    await execOrThrow(
      runtime,
      "git",
      ["rev-parse", "--path-format=absolute", "--show-toplevel"],
      "git rev-parse --show-toplevel",
    )
  ).trim();
  const commonDir = (
    await execOrThrow(
      runtime,
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      "git rev-parse --git-common-dir",
    )
  ).trim();
  const primaryClone = dirname(commonDir);

  if (
    runtime.canonicalPath(showToplevel) !== runtime.canonicalPath(primaryClone)
  ) {
    throw new Error(
      `Refusing: run bun run ticket:start from the primary clone (${primaryClone}), not from a linked worktree (${showToplevel}).`,
    );
  }

  const statusOut = await execOrThrow(
    runtime,
    "git",
    ["status", "--short"],
    "git status --short",
    { cwd: primaryClone },
  );
  if (statusOut.trim().length > 0) {
    throw new Error(
      `Refusing: primary clone has uncommitted changes: ${primaryClone}`,
    );
  }

  const headRes = await runtime.exec(
    "git",
    ["symbolic-ref", "--quiet", "--short", "HEAD"],
    { cwd: primaryClone },
  );
  const currentBranch = headRes.exitCode === 0 ? headRes.stdout.trim() : "";
  if (currentBranch !== "main") {
    throw new Error(
      `Refusing: primary clone is on ${currentBranch || "detached HEAD"}, not main: ${primaryClone}`,
    );
  }

  return primaryClone;
}

/**
 * Runs the complete ticket-start CLI workflow.
 *
 * @param argv - CLI arguments excluding executable and script path.
 * @param runtime - Injectable process/IO runtime seam.
 * @returns Exit code (`0` success, `1` refusal or runtime failure, `2` usage error).
 */
function formatIssueHeaderLines(
  issue: IssueView,
  openSubIssueCount: number | null,
  prefix = "",
): string[] {
  const lines = [
    `${prefix}Issue: #${issue.number} ${issue.title} (${issue.url})`,
    `${prefix}Labels: ${issue.labels.length > 0 ? issue.labels.join(", ") : "none"}`,
  ];
  if (openSubIssueCount !== null) {
    lines.push(`${prefix}Open sub-issues: ${openSubIssueCount}`);
  }
  return lines;
}

export async function runTicketStart(
  argv: readonly string[],
  runtime: TicketStartRuntime,
): Promise<number> {
  return runWorkflowCli(
    argv,
    runtime,
    parseTicketStartArgs,
    formatUsage,
    async (options) => {
      let issueRef: ParsedIssueReference;
      try {
        issueRef = parseIssueReference(options.issueInput);
      } catch (error) {
        runtime.writeStderr(
          error instanceof Error ? error.message : String(error),
        );
        return 2;
      }

      return executeTicketStart(issueRef, options, runtime);
    },
  );
}

async function executeTicketStart(
  issueRef: ParsedIssueReference,
  options: TicketStartCliOptions,
  runtime: TicketStartRuntime,
): Promise<number> {
  try {
    const primaryClone = await verifyPrimaryClone(runtime);

    if (issueRef.nwo) {
      const originUrl = (
        await execOrThrow(
          runtime,
          "git",
          ["remote", "get-url", "origin"],
          "git remote get-url origin",
          { cwd: primaryClone },
        )
      ).trim();
      const originNwo = extractGithubNwo(originUrl);
      if (originNwo !== issueRef.nwo) {
        throw new Error(
          `Refusing: issue URL repository (${issueRef.nwo}) does not match origin repository (${originNwo ?? originUrl}).`,
        );
      }
    }

    const issueRaw = await execOrThrow(
      runtime,
      "gh",
      [
        "issue",
        "view",
        String(issueRef.number),
        "--json",
        "number,title,state,url,labels,assignees",
      ],
      `gh issue view #${issueRef.number}`,
      { cwd: primaryClone },
    );
    const issue = parseIssueView(issueRaw);

    if (issue.state !== "OPEN") {
      throw new Error(
        `Refusing: issue #${issue.number} is ${issue.state} (${issue.title}).`,
      );
    }

    const blockersRaw = await execOrThrow(
      runtime,
      "gh",
      [
        "api",
        "--paginate",
        `repos/{owner}/{repo}/issues/${issue.number}/dependencies/blocked_by`,
        "--jq",
        ".[] | {number, title, state}",
      ],
      `gh api blocked_by for #${issue.number}`,
      { cwd: primaryClone },
    );
    const openBlockers = parseNdjsonRecords(
      blockersRaw,
      isBlockerRecord,
    ).filter((blocker) => blocker.state.toLowerCase() === "open");
    if (openBlockers.length > 0) {
      const list = openBlockers
        .map((blocker) => `#${blocker.number} ${blocker.title}`)
        .join("\n");
      throw new Error(
        `Refusing: issue #${issue.number} has open blockers:\n${list}`,
      );
    }

    let openSubIssueCount: number | null = null;
    if (issue.labels.includes("type:spec")) {
      const subsRaw = await execOrThrow(
        runtime,
        "gh",
        [
          "api",
          "--paginate",
          `repos/{owner}/{repo}/issues/${issue.number}/sub_issues`,
          "--jq",
          ".[] | {number, state}",
        ],
        `gh api sub_issues for #${issue.number}`,
        { cwd: primaryClone },
      );
      openSubIssueCount = parseNdjsonRecords(subsRaw, isSubIssueRecord).filter(
        (sub) => sub.state.toLowerCase() === "open",
      ).length;
    }

    const developListRaw = await execOrThrow(
      runtime,
      "gh",
      ["issue", "develop", String(issue.number), "--list"],
      `gh issue develop ${issue.number} --list`,
      { cwd: primaryClone },
    );
    const existingBranch = parseLinkedBranch(developListRaw);
    const worktreesRaw = await execOrThrow(
      runtime,
      "git",
      ["worktree", "list", "--porcelain"],
      "git worktree list --porcelain",
      { cwd: primaryClone },
    );
    const worktrees = parseWorktreePorcelain(worktreesRaw);
    const existingWorktree = existingBranch
      ? worktrees.find((wt) => wt.branch === existingBranch)
      : undefined;

    const repoName = basename(primaryClone);
    const projectScript = join(
      primaryClone,
      "scripts",
      "workflow",
      "project-status.sh",
    );

    if (options.dryRun) {
      const lines = formatIssueHeaderLines(
        issue,
        openSubIssueCount,
        "[dry-run] ",
      );
      lines.push(
        `[dry-run] Sync: git fetch origin main && git pull --ff-only origin main (${primaryClone})`,
      );
      lines.push(
        `[dry-run] Assign: gh issue edit ${issue.number} --add-assignee @me`,
      );
      if (existingBranch) {
        lines.push(`[dry-run] Branch: reuse linked branch ${existingBranch}`);
      } else {
        lines.push(
          `[dry-run] Branch: gh issue develop ${issue.number} --base main`,
        );
      }
      if (existingWorktree) {
        const hasNodeModules = runtime.pathExists(
          join(existingWorktree.path, "node_modules"),
        );
        lines.push(
          `[dry-run] Worktree: reuse worktree ${existingWorktree.path} (${hasNodeModules ? "skip bun install" : "run bun install (node_modules missing)"})`,
        );
      } else {
        const targetPath = join(
          runtime.homeDir,
          "worktrees",
          repoName,
          existingBranch ?? "<linked-branch>",
        );
        lines.push(
          `[dry-run] Worktree: git worktree add ${targetPath} && bun install`,
        );
      }

      if (options.noProject) {
        lines.push("[dry-run] Project: skipped (--no-project)");
      } else {
        const projOut = await execOrThrow(
          runtime,
          projectScript,
          [String(issue.number), "In Progress", "--with-parent", "--dry-run"],
          "project-status.sh --dry-run",
          { cwd: primaryClone },
        );
        for (const line of projOut.trim().split(/\r?\n/)) {
          if (line) lines.push(line);
        }
      }

      runtime.writeStdout(lines.join("\n"));
      return 0;
    }

    await execOrThrow(
      runtime,
      "git",
      ["fetch", "origin", "main"],
      "git fetch origin main",
      { cwd: primaryClone },
    );
    await execOrThrow(
      runtime,
      "git",
      ["pull", "--ff-only", "origin", "main"],
      "git pull --ff-only origin main",
      { cwd: primaryClone },
    );

    await execOrThrow(
      runtime,
      "gh",
      ["issue", "edit", String(issue.number), "--add-assignee", "@me"],
      `gh issue edit #${issue.number} --add-assignee @me`,
      { cwd: primaryClone },
    );
    if (!existingBranch) {
      await execOrThrow(
        runtime,
        "gh",
        ["issue", "develop", String(issue.number), "--base", "main"],
        `gh issue develop ${issue.number} --base main`,
        { cwd: primaryClone },
      );
    }

    await execOrThrow(runtime, "git", ["fetch", "origin"], "git fetch origin", {
      cwd: primaryClone,
    });
    const refreshedDevelopRaw = await execOrThrow(
      runtime,
      "gh",
      ["issue", "develop", String(issue.number), "--list"],
      `gh issue develop ${issue.number} --list`,
      { cwd: primaryClone },
    );
    const branch = parseLinkedBranch(refreshedDevelopRaw);
    if (!branch) {
      throw new Error(
        `Failed to resolve linked branch for issue #${issue.number}.`,
      );
    }

    const refreshedWorktreesRaw = await execOrThrow(
      runtime,
      "git",
      ["worktree", "list", "--porcelain"],
      "git worktree list --porcelain",
      { cwd: primaryClone },
    );
    const matchedWorktree = parseWorktreePorcelain(refreshedWorktreesRaw).find(
      (wt) => wt.branch === branch,
    );

    let worktreePath: string;
    let worktreeAction: "created" | "reused";
    let depsAction: "dependencies installed" | "dependencies present";

    if (matchedWorktree) {
      worktreePath = matchedWorktree.path;
      worktreeAction = "reused";
      if (runtime.pathExists(join(worktreePath, "node_modules"))) {
        depsAction = "dependencies present";
      } else {
        await execOrThrow(runtime, "bun", ["install"], "bun install", {
          cwd: worktreePath,
        });
        depsAction = "dependencies installed";
      }
    } else {
      worktreePath = join(runtime.homeDir, "worktrees", repoName, branch);
      if (runtime.pathExists(worktreePath)) {
        throw new Error(
          `Target path already exists outside registered worktrees: ${worktreePath}`,
        );
      }
      runtime.mkdir(dirname(worktreePath));
      await execOrThrow(
        runtime,
        "git",
        ["worktree", "add", worktreePath, branch],
        `git worktree add ${worktreePath}`,
        { cwd: primaryClone },
      );
      await execOrThrow(runtime, "bun", ["install"], "bun install", {
        cwd: worktreePath,
      });
      worktreeAction = "created";
      depsAction = "dependencies installed";
    }

    const summaryLines = [
      ...formatIssueHeaderLines(issue, openSubIssueCount),
      `Branch: ${branch}`,
      `Worktree: ${worktreePath} (${worktreeAction}, ${depsAction})`,
    ];

    if (options.noProject) {
      summaryLines.push("Project: skipped (--no-project)");
      summaryLines.push(`Next: cd ${worktreePath}`);
      runtime.writeStdout(summaryLines.join("\n"));
      return 0;
    }

    const projRes = await runtime.exec(
      projectScript,
      [String(issue.number), "In Progress", "--with-parent"],
      { cwd: primaryClone },
    );
    if (projRes.exitCode === 0) {
      const projMsg =
        projRes.stdout.trim().split(/\r?\n/).filter(Boolean).join("; ") ||
        "Updated";
      summaryLines.push(`Project: ${projMsg}`);
      summaryLines.push(`Next: cd ${worktreePath}`);
      runtime.writeStdout(summaryLines.join("\n"));
      return 0;
    }

    summaryLines.push("Project: update failed (see stderr)");
    summaryLines.push(`Next: cd ${worktreePath}`);
    runtime.writeStdout(summaryLines.join("\n"));
    const errDetail =
      projRes.stderr.trim() ||
      projRes.stdout.trim() ||
      `exit code ${projRes.exitCode}`;
    runtime.writeStderr(
      `Project #8 status update failed: ${errDetail}. Your worktree is ready; re-run bun run ticket:start ${issue.number} after fixing the issue.`,
    );
    return 1;
  } catch (error) {
    runtime.writeStderr(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

/**
 * Builds the default Bun/Node production runtime for starting a ticket worktree.
 *
 * @param env - Optional environment map override for testing.
 * @returns Production {@link TicketStartRuntime}.
 */
export function createDefaultRuntime(
  env: Record<string, string | undefined> = process.env,
): TicketStartRuntime {
  return {
    ...createBaseWorkflowRuntime(env),
    pathExists: (targetPath) => existsSync(targetPath),
    mkdir: (dirPath) => {
      mkdirSync(dirPath, { recursive: true });
    },
    canonicalPath: (dirPath) => {
      try {
        return realpathSync(dirPath);
      } catch {
        return dirPath;
      }
    },
  };
}

/**
 * Formats CLI usage instructions for starting a ticket worktree.
 *
 * @returns Help text shown for `--help` and invalid-argument errors.
 */
export function formatUsage(): string {
  return [
    "Usage: bun run ticket:start <issue-number-or-url> [options]",
    "",
    "Arguments:",
    "  <issue-number-or-url>  Issue number (183, #183) or GitHub issue URL",
    "",
    "Options:",
    "  --dry-run              Preview preflight checks and planned actions without mutating anything",
    "  --no-project           Skip updating Project #8 status to In Progress",
    "  -h, --help             Show this help message",
  ].join("\n");
}

/**
 * Parses an issue number, `#`-prefixed number, or GitHub issue URL.
 *
 * @param input - Raw CLI positional argument.
 * @returns Normalized issue number and optional lowercase `owner/repo` slug.
 * @throws When the input is not a positive issue number or GitHub issue URL.
 */
export function parseIssueReference(input: string): ParsedIssueReference {
  const trimmed = input.trim();
  const numericMatch = /^#?([0-9]+)$/.exec(trimmed);
  if (numericMatch?.[1]) {
    const num = Number(numericMatch[1]);
    if (Number.isInteger(num) && num > 0) {
      return { number: num, nwo: null };
    }
    throw new Error(`Invalid issue reference: ${input}`);
  }

  const urlMatch =
    /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/([0-9]+)(?:\/)?(?:\?[^#]*)?(?:#.*)?$/.exec(
      trimmed,
    );
  if (urlMatch?.[1] && urlMatch[2]) {
    const num = Number(urlMatch[2]);
    if (Number.isInteger(num) && num > 0) {
      return { number: num, nwo: urlMatch[1].toLowerCase() };
    }
  }

  throw new Error(
    `Invalid issue reference: ${input}. Expected an issue number (183, #183) or GitHub issue URL.`,
  );
}

/**
 * Parses CLI flags and the target issue argument for `ticket:start`.
 *
 * @param argv - Argument list excluding the executable and script path.
 * @returns Normalized CLI options.
 * @throws When flags are unknown or the positional issue argument is missing or duplicated.
 */
export function parseTicketStartArgs(
  argv: readonly string[],
): TicketStartCliOptions {
  let issueInput = "";
  let dryRun = false;
  let noProject = false;

  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") {
      return { issueInput: "", dryRun: false, noProject: false, help: true };
    }
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--no-project") {
      noProject = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown argument: ${arg}\n\n${formatUsage()}`);
    } else if (issueInput) {
      throw new Error(`Unexpected extra argument: ${arg}\n\n${formatUsage()}`);
    } else {
      issueInput = arg;
    }
  }

  if (!issueInput) {
    throw new Error(`Missing issue number or URL.\n\n${formatUsage()}`);
  }

  return { issueInput, dryRun, noProject, help: false };
}

/**
 * Parses newline-delimited JSON output into validated records.
 *
 * @param output - Raw NDJSON string returned by `gh api --paginate --jq`.
 * @param guard - Type guard validating each parsed JSON value.
 * @returns Array of validated records.
 */
export function parseNdjsonRecords<T>(
  output: string,
  guard: (value: unknown) => value is T,
): T[] {
  const items: T[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parsed: unknown = JSON.parse(line);
    if (guard(parsed)) {
      items.push(parsed);
    }
  }
  return items;
}

/**
 * Extracts the first linked branch name from `gh issue develop --list` output.
 *
 * @param output - Raw stdout from `gh issue develop <issue> --list`.
 * @returns First branch name, or `null` when no linked branch exists.
 */
export function parseLinkedBranch(output: string): string | null {
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    return line.split("\t")[0]?.trim() ?? null;
  }
  return null;
}

void runWorkflowCliMain(import.meta.main, runTicketStart, createDefaultRuntime);
