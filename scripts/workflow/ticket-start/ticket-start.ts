import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  extractGithubNwo,
  parseWorktreePorcelain,
} from "../branch-cleanup/branch-cleanup";
import {
  buildProjectIssueQuery,
  checkProjectScope,
  executeScopedIssueGraphql,
  extractGraphqlNodes,
  extractProjectItemId,
  formatDryRunLines,
  parseGraphqlData,
  parsePlanningStatuses,
  updateProjectStatus,
  type ProjectStatusIssueTarget,
  type ProjectStatusSnapshot,
} from "../project-status/project-status";
import {
  createBaseWorkflowRuntime,
  execOrThrow,
  formatErrorMessage,
  isRecord,
  runWorkflowCli,
  runWorkflowCliMain,
  type WorkflowCommandResult,
  type WorkflowIoRuntime,
  type WorkflowRuntimeSeam,
} from "../workflow-runtime/workflow-runtime";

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

interface PrimaryCloneContext {
  primaryClone: string;
  originNwo: string;
  worktrees: ReturnType<typeof parseWorktreePorcelain>;
}

interface TicketPreflightData {
  viewerLogin: string;
  issue: {
    id: string;
    number: number;
    title: string;
    state: string;
    url: string;
    labels: string[];
    assignees: string[];
    linkedBranch: string | null;
    openBlockers: Array<{ number: number; title: string }>;
    openSubIssueCount: number | null;
  };
  projectSnapshot: Omit<ProjectStatusSnapshot, "hasProjectScope">;
  queryHasProjectItems: boolean;
}

interface WorktreeOutcome {
  branch: string;
  worktreePath: string;
  worktreeAction: "created" | "reused";
  depsAction: "dependencies installed" | "dependencies present";
}

const BUN_INSTALL_ARGS = [
  "install",
  "--frozen-lockfile",
  "--prefer-offline",
] as const;

function reportProgress(
  runtime: Pick<TicketStartRuntime, "isStderrTty" | "writeStderr">,
  message: string,
): void {
  if (runtime.isStderrTty === true) {
    runtime.writeStderr(message);
  }
}

function extractNodeNameList(value: unknown, key: string): string[] {
  const result: string[] = [];
  for (const node of extractGraphqlNodes(value)) {
    if (typeof node[key] === "string") {
      result.push(node[key]);
    }
  }
  return result;
}

function parseProjectTarget(
  node: Record<string, unknown>,
): ProjectStatusIssueTarget | null {
  if (
    typeof node.id !== "string" ||
    typeof node.number !== "number" ||
    typeof node.state !== "string"
  ) {
    return null;
  }
  return {
    id: node.id,
    number: node.number,
    state: node.state,
    projectItemId: extractProjectItemId(node),
  };
}

function parseLinkedBranchName(
  issueNode: Record<string, unknown>,
): string | null {
  for (const node of extractGraphqlNodes(issueNode.linkedBranches)) {
    if (
      isRecord(node.ref) &&
      typeof node.ref.name === "string" &&
      node.ref.name.trim()
    ) {
      return node.ref.name.trim();
    }
  }
  return null;
}

function parseOpenBlockers(
  issueNode: Record<string, unknown>,
): Array<{ number: number; title: string }> {
  return extractGraphqlNodes(issueNode.blockedBy).flatMap((node) =>
    typeof node.number === "number" &&
    typeof node.title === "string" &&
    typeof node.state === "string" &&
    node.state.toLowerCase() === "open"
      ? [{ number: node.number, title: node.title }]
      : [],
  );
}

function countOpenSubIssues(issueNode: Record<string, unknown>): number {
  let count = 0;
  for (const node of extractGraphqlNodes(issueNode.subIssues)) {
    if (typeof node.state === "string" && node.state.toLowerCase() === "open") {
      count += 1;
    }
  }
  return count;
}

function buildTicketPreflightQuery(includeProjectFields: boolean): string {
  return buildProjectIssueQuery({
    includeProjectItems: includeProjectFields,
    includeParent: true,
    includeViewer: true,
    extraIssueFields: `title
      url
      labels(first: 20) { nodes { name } }
      assignees(first: 20) { nodes { login } }
      linkedBranches(first: 10) { nodes { ref { name } } }
      blockedBy(first: 20) { pageInfo { hasNextPage endCursor } nodes { number title state } }
      subIssues(first: 50) { pageInfo { hasNextPage endCursor } nodes { number state } }`,
  });
}

function parseConnectionPageInfo(connection: unknown): {
  hasNextPage: boolean;
  endCursor: string | null;
} {
  if (!isRecord(connection) || !isRecord(connection.pageInfo)) {
    return { hasNextPage: false, endCursor: null };
  }
  return {
    hasNextPage: connection.pageInfo.hasNextPage === true,
    endCursor:
      typeof connection.pageInfo.endCursor === "string"
        ? connection.pageInfo.endCursor
        : null,
  };
}

async function paginateIssueConnection(
  runtime: Pick<TicketStartRuntime, "exec">,
  options: {
    owner: string;
    name: string;
    issueNumber: number;
    field: "blockedBy" | "subIssues";
    pageSize: number;
    selection: string;
    initialConnection: unknown;
    cwd: string;
    onPage: (issueNode: Record<string, unknown>) => void;
  },
): Promise<void> {
  const fetchNextPage = async (connection: unknown): Promise<void> => {
    const page = parseConnectionPageInfo(connection);
    if (!page.hasNextPage || !page.endCursor) return;
    const query = `query($owner: String!, $name: String!, $number: Int!, $after: String!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      ${options.field}(first: ${options.pageSize}, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ${options.selection} }
      }
    }
  }
}`;
    const raw = await execOrThrow(
      runtime,
      "gh",
      [
        "api",
        "graphql",
        "-f",
        `query=${query}`,
        "-f",
        `owner=${options.owner}`,
        "-f",
        `name=${options.name}`,
        "-F",
        `number=${options.issueNumber}`,
        "-f",
        `after=${page.endCursor}`,
      ],
      `gh api graphql ${options.field} page for #${options.issueNumber}`,
      { cwd: options.cwd },
    );
    const data = parseGraphqlData(raw);
    const repo = data.repository;
    const issueNode =
      isRecord(repo) && isRecord(repo.issue) ? repo.issue : null;
    if (!issueNode) return;
    options.onPage(issueNode);
    await fetchNextPage(issueNode[options.field]);
  };
  await fetchNextPage(options.initialConnection);
}

function parseTicketPreflightResponse(
  raw: string,
  issueNumber: number,
  queryHasProjectItems: boolean,
): { preflight: TicketPreflightData; issueNode: Record<string, unknown> } {
  const data = parseGraphqlData(raw);
  const viewerLogin =
    isRecord(data.viewer) && typeof data.viewer.login === "string"
      ? data.viewer.login
      : "";
  const repo = data.repository;
  if (!isRecord(repo) || !isRecord(repo.issue)) {
    throw new Error(`Issue #${issueNumber} was not found in repository.`);
  }
  const node = repo.issue;
  if (
    typeof node.id !== "string" ||
    typeof node.number !== "number" ||
    typeof node.title !== "string" ||
    typeof node.state !== "string" ||
    typeof node.url !== "string"
  ) {
    throw new Error("Unexpected GraphQL issue shape from GitHub.");
  }

  const labels = extractNodeNameList(node.labels, "name");
  const issueTarget: ProjectStatusIssueTarget = {
    id: node.id,
    number: node.number,
    state: node.state,
    projectItemId: extractProjectItemId(node),
  };
  const parentTarget = isRecord(node.parent)
    ? parseProjectTarget(node.parent)
    : null;

  return {
    preflight: {
      viewerLogin,
      issue: {
        id: node.id,
        number: node.number,
        title: node.title,
        state: node.state,
        url: node.url,
        labels,
        assignees: extractNodeNameList(node.assignees, "login"),
        linkedBranch: parseLinkedBranchName(node),
        openBlockers: parseOpenBlockers(node),
        openSubIssueCount: labels.includes("type:spec")
          ? countOpenSubIssues(node)
          : null,
      },
      projectSnapshot: {
        planningStatuses: parsePlanningStatuses(repo),
        issue: issueTarget,
        parent: parentTarget,
      },
      queryHasProjectItems,
    },
    issueNode: node,
  };
}

async function fetchTicketPreflight(
  runtime: Pick<TicketStartRuntime, "exec">,
  options: {
    originNwo: string;
    issueNumber: number;
    includeProjectFields: boolean;
    cwd: string;
  },
): Promise<TicketPreflightData> {
  const [owner = "", name = ""] = options.originNwo.split("/");
  const { raw, hasProjectItems } = await executeScopedIssueGraphql(runtime, {
    owner,
    name,
    issueNumber: options.issueNumber,
    includeProjectItems: options.includeProjectFields,
    buildQuery: buildTicketPreflightQuery,
    label: `gh api graphql preflight for #${options.issueNumber}`,
    cwd: options.cwd,
  });

  const { preflight, issueNode } = parseTicketPreflightResponse(
    raw,
    options.issueNumber,
    hasProjectItems,
  );

  await paginateIssueConnection(runtime, {
    owner,
    name,
    issueNumber: options.issueNumber,
    field: "blockedBy",
    pageSize: 20,
    selection: "number title state",
    initialConnection: issueNode.blockedBy,
    cwd: options.cwd,
    onPage: (pageNode) => {
      preflight.issue.openBlockers.push(...parseOpenBlockers(pageNode));
    },
  });

  if (preflight.issue.openSubIssueCount !== null) {
    await paginateIssueConnection(runtime, {
      owner,
      name,
      issueNumber: options.issueNumber,
      field: "subIssues",
      pageSize: 50,
      selection: "number state",
      initialConnection: issueNode.subIssues,
      cwd: options.cwd,
      onPage: (pageNode) => {
        preflight.issue.openSubIssueCount =
          (preflight.issue.openSubIssueCount ?? 0) +
          countOpenSubIssues(pageNode);
      },
    });
  }

  return preflight;
}

async function verifyPrimaryClone(
  runtime: TicketStartRuntime,
  expectedNwo: string | null,
): Promise<PrimaryCloneContext> {
  const [showToplevelRaw, commonDirRaw] = await Promise.all([
    execOrThrow(
      runtime,
      "git",
      ["rev-parse", "--path-format=absolute", "--show-toplevel"],
      "git rev-parse --show-toplevel",
    ),
    execOrThrow(
      runtime,
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      "git rev-parse --git-common-dir",
    ),
  ]);
  const showToplevel = showToplevelRaw.trim();
  const primaryClone = dirname(commonDirRaw.trim());

  if (
    runtime.canonicalPath(showToplevel) !== runtime.canonicalPath(primaryClone)
  ) {
    throw new Error(
      `Refusing: run bun run ticket:start from the primary clone (${primaryClone}), not from a linked worktree (${showToplevel}).`,
    );
  }

  const [statusOut, headRes, originUrlRaw, worktreesRaw] = await Promise.all([
    execOrThrow(runtime, "git", ["status", "--short"], "git status --short", {
      cwd: primaryClone,
    }),
    runtime.exec("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], {
      cwd: primaryClone,
    }),
    execOrThrow(
      runtime,
      "git",
      ["remote", "get-url", "origin"],
      "git remote get-url origin",
      { cwd: primaryClone },
    ),
    execOrThrow(
      runtime,
      "git",
      ["worktree", "list", "--porcelain"],
      "git worktree list --porcelain",
      { cwd: primaryClone },
    ),
  ]);

  if (statusOut.trim().length > 0) {
    throw new Error(
      `Refusing: primary clone has uncommitted changes: ${primaryClone}`,
    );
  }

  const currentBranch = headRes.exitCode === 0 ? headRes.stdout.trim() : "";
  if (currentBranch !== "main") {
    throw new Error(
      `Refusing: primary clone is on ${currentBranch || "detached HEAD"}, not main: ${primaryClone}`,
    );
  }

  const originUrl = originUrlRaw.trim();
  const originNwo = extractGithubNwo(originUrl);
  if (!originNwo) {
    throw new Error(
      `Refusing: unable to parse GitHub repository from origin remote (${originUrl}).`,
    );
  }
  if (expectedNwo && originNwo !== expectedNwo) {
    throw new Error(
      `Refusing: issue URL repository (${expectedNwo}) does not match origin repository (${originNwo}).`,
    );
  }

  return {
    primaryClone,
    originNwo,
    worktrees: parseWorktreePorcelain(worktreesRaw),
  };
}

function formatIssueHeaderLines(
  issue: TicketPreflightData["issue"],
  prefix = "",
): string[] {
  const lines = [
    `${prefix}Issue: #${issue.number} ${issue.title} (${issue.url})`,
    `${prefix}Labels: ${issue.labels.length > 0 ? issue.labels.join(", ") : "none"}`,
  ];
  if (issue.openSubIssueCount !== null) {
    lines.push(`${prefix}Open sub-issues: ${issue.openSubIssueCount}`);
  }
  return lines;
}

function buildDryRunOutput(
  preflight: TicketPreflightData,
  context: PrimaryCloneContext,
  noProject: boolean,
  runtime: TicketStartRuntime,
): string {
  const { issue } = preflight;
  const lines = formatIssueHeaderLines(issue, "[dry-run] ");
  lines.push(
    `[dry-run] Sync: git fetch origin main && git pull --ff-only origin main (${context.primaryClone})`,
  );
  lines.push(
    `[dry-run] Assign: gh issue edit ${issue.number} --add-assignee @me`,
  );
  if (issue.linkedBranch) {
    lines.push(`[dry-run] Branch: reuse linked branch ${issue.linkedBranch}`);
  } else {
    lines.push(
      `[dry-run] Branch: gh issue develop ${issue.number} --base main`,
    );
  }

  const existingWorktree = issue.linkedBranch
    ? context.worktrees.find((wt) => wt.branch === issue.linkedBranch)
    : undefined;
  if (existingWorktree) {
    const hasNodeModules = runtime.pathExists(
      join(existingWorktree.path, "node_modules"),
    );
    lines.push(
      `[dry-run] Worktree: reuse worktree ${existingWorktree.path} (${hasNodeModules ? "skip bun install" : "run bun install --frozen-lockfile --prefer-offline (node_modules missing)"})`,
    );
  } else {
    const repoName = basename(context.primaryClone);
    const targetPath = join(
      runtime.homeDir,
      "worktrees",
      repoName,
      issue.linkedBranch ?? "<linked-branch>",
    );
    lines.push(
      `[dry-run] Worktree: git worktree add ${targetPath} && bun install --frozen-lockfile --prefer-offline`,
    );
  }

  if (noProject) {
    lines.push("[dry-run] Project: skipped (--no-project)");
  } else {
    lines.push(...formatDryRunLines(issue.number, "In Progress", true));
  }

  return lines.join("\n");
}

function parseDevelopedBranchUrl(stdout: string): string | null {
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = /https:\/\/github\.com\/[^/]+\/[^/]+\/tree\/(\S+)/.exec(
      rawLine.trim(),
    );
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

async function resolveBranchName(
  runtime: TicketStartRuntime,
  issueNumber: number,
  existingBranch: string | null,
  primaryClone: string,
): Promise<string> {
  if (existingBranch) return existingBranch;

  const developOut = await execOrThrow(
    runtime,
    "gh",
    ["issue", "develop", String(issueNumber), "--base", "main"],
    `gh issue develop ${issueNumber} --base main`,
    { cwd: primaryClone },
  );
  const fromStdout = parseDevelopedBranchUrl(developOut);
  if (fromStdout) return fromStdout;

  const listOut = await execOrThrow(
    runtime,
    "gh",
    ["issue", "develop", String(issueNumber), "--list"],
    `gh issue develop ${issueNumber} --list`,
    { cwd: primaryClone },
  );
  const fromList = parseLinkedBranch(listOut);
  if (!fromList) {
    throw new Error(
      `Failed to resolve linked branch for issue #${issueNumber}.`,
    );
  }
  return fromList;
}

async function prepareBranchAndWorktree(
  runtime: TicketStartRuntime,
  issueNumber: number,
  existingBranch: string | null,
  context: PrimaryCloneContext,
): Promise<WorktreeOutcome> {
  const branch = await resolveBranchName(
    runtime,
    issueNumber,
    existingBranch,
    context.primaryClone,
  );
  const matchedWorktree = context.worktrees.find((wt) => wt.branch === branch);

  if (matchedWorktree) {
    const worktreePath = matchedWorktree.path;
    if (runtime.pathExists(join(worktreePath, "node_modules"))) {
      return {
        branch,
        worktreePath,
        worktreeAction: "reused",
        depsAction: "dependencies present",
      };
    }
    await execOrThrow(
      runtime,
      "bun",
      BUN_INSTALL_ARGS,
      "bun install --frozen-lockfile --prefer-offline",
      { cwd: worktreePath },
    );
    return {
      branch,
      worktreePath,
      worktreeAction: "reused",
      depsAction: "dependencies installed",
    };
  }

  const repoName = basename(context.primaryClone);
  const worktreePath = join(runtime.homeDir, "worktrees", repoName, branch);
  if (runtime.pathExists(worktreePath)) {
    throw new Error(
      `Target path already exists outside registered worktrees: ${worktreePath}`,
    );
  }

  await execOrThrow(
    runtime,
    "git",
    ["fetch", "origin", branch],
    `git fetch origin ${branch}`,
    { cwd: context.primaryClone },
  );
  runtime.mkdir(dirname(worktreePath));
  await execOrThrow(
    runtime,
    "git",
    ["worktree", "add", worktreePath, branch],
    `git worktree add ${worktreePath}`,
    { cwd: context.primaryClone },
  );
  await execOrThrow(
    runtime,
    "bun",
    BUN_INSTALL_ARGS,
    "bun install --frozen-lockfile --prefer-offline",
    { cwd: worktreePath },
  );

  return {
    branch,
    worktreePath,
    worktreeAction: "created",
    depsAction: "dependencies installed",
  };
}

async function ensureSelfAssigned(
  runtime: TicketStartRuntime,
  issue: TicketPreflightData["issue"],
  viewerLogin: string,
  primaryClone: string,
): Promise<void> {
  const viewerLower = viewerLogin.toLowerCase();
  const alreadyAssigned =
    viewerLower.length > 0 &&
    issue.assignees.some((login) => login.toLowerCase() === viewerLower);
  if (alreadyAssigned) return;

  await execOrThrow(
    runtime,
    "gh",
    ["issue", "edit", String(issue.number), "--add-assignee", "@me"],
    `gh issue edit #${issue.number} --add-assignee @me`,
    { cwd: primaryClone },
  );
}

/**
 * Runs the complete ticket-start CLI workflow.
 *
 * @param argv - CLI arguments excluding executable and script path.
 * @param runtime - Injectable process/IO runtime seam.
 * @returns Exit code (`0` success, `1` refusal or runtime failure, `2` usage error).
 */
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
        runtime.writeStderr(formatErrorMessage(error));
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
    reportProgress(
      runtime,
      `Checking repository and issue #${issueRef.number}...`,
    );
    const context = await verifyPrimaryClone(runtime, issueRef.nwo);

    const includeProjectFields = !options.dryRun && !options.noProject;
    const preflightPromise = fetchTicketPreflight(runtime, {
      originNwo: context.originNwo,
      issueNumber: issueRef.number,
      includeProjectFields,
      cwd: context.primaryClone,
    });

    const [preflight, , authHasProjectScope] = options.dryRun
      ? [await preflightPromise, "", false]
      : await Promise.all([
          preflightPromise,
          execOrThrow(
            runtime,
            "git",
            ["fetch", "origin", "main"],
            "git fetch origin main",
            { cwd: context.primaryClone },
          ),
          options.noProject
            ? Promise.resolve(false)
            : checkProjectScope(runtime, context.primaryClone),
        ]);

    const { issue } = preflight;
    if (issue.state !== "OPEN") {
      throw new Error(
        `Refusing: issue #${issue.number} is ${issue.state} (${issue.title}).`,
      );
    }

    if (issue.openBlockers.length > 0) {
      const list = issue.openBlockers
        .map((blocker) => `#${blocker.number} ${blocker.title}`)
        .join("\n");
      throw new Error(
        `Refusing: issue #${issue.number} has open blockers:\n${list}`,
      );
    }

    if (options.dryRun) {
      runtime.writeStdout(
        buildDryRunOutput(preflight, context, options.noProject, runtime),
      );
      return 0;
    }

    reportProgress(runtime, "Syncing main and resolving branch...");
    await execOrThrow(
      runtime,
      "git",
      ["pull", "--ff-only", "origin", "main"],
      "git pull --ff-only origin main",
      { cwd: context.primaryClone },
    );

    reportProgress(
      runtime,
      "Preparing worktree, dependencies, and Project #8...",
    );

    const lane1Promise = prepareBranchAndWorktree(
      runtime,
      issue.number,
      issue.linkedBranch,
      context,
    );
    const assignPromise = ensureSelfAssigned(
      runtime,
      issue,
      preflight.viewerLogin,
      context.primaryClone,
    );
    const projectPromise = options.noProject
      ? Promise.resolve(null)
      : updateProjectStatus(runtime, {
          issueNumber: issue.number,
          status: "In Progress",
          withParent: true,
          dryRun: false,
          cwd: context.primaryClone,
          prefetched: {
            ...preflight.projectSnapshot,
            hasProjectScope:
              authHasProjectScope && preflight.queryHasProjectItems,
          },
        });

    const [lane1Result, assignResult, projectResult] = await Promise.allSettled(
      [lane1Promise, assignPromise, projectPromise],
    );

    if (lane1Result.status === "rejected") {
      throw lane1Result.reason;
    }
    if (assignResult.status === "rejected") {
      throw assignResult.reason;
    }

    const worktree = lane1Result.value;
    const summaryLines = [
      ...formatIssueHeaderLines(issue),
      `Branch: ${worktree.branch}`,
      `Worktree: ${worktree.worktreePath} (${worktree.worktreeAction}, ${worktree.depsAction})`,
    ];

    if (options.noProject) {
      summaryLines.push("Project: skipped (--no-project)");
      summaryLines.push(`Next: cd ${worktree.worktreePath}`);
      runtime.writeStdout(summaryLines.join("\n"));
      return 0;
    }

    if (projectResult.status === "fulfilled") {
      const projMsg =
        projectResult.value?.lines.filter(Boolean).join("; ") || "Updated";
      summaryLines.push(`Project: ${projMsg}`);
      summaryLines.push(`Next: cd ${worktree.worktreePath}`);
      runtime.writeStdout(summaryLines.join("\n"));
      return 0;
    }

    summaryLines.push("Project: update failed (see stderr)");
    summaryLines.push(`Next: cd ${worktree.worktreePath}`);
    runtime.writeStdout(summaryLines.join("\n"));
    const errDetail = formatErrorMessage(projectResult.reason);
    runtime.writeStderr(
      `Project #8 status update failed: ${errDetail}. Your worktree is ready; re-run bun run ticket:start ${issue.number} after fixing the issue.`,
    );
    return 1;
  } catch (error) {
    runtime.writeStderr(formatErrorMessage(error));
    return 1;
  }
}

/**
 * Builds the default Bun/Node production runtime for starting a ticket worktree.
 *
 * @param env - Optional environment map override for testing.
 * @param seam - Optional TTY seam override for testing.
 * @returns Production {@link TicketStartRuntime}.
 */
export function createDefaultRuntime(
  env: Record<string, string | undefined> = process.env,
  seam?: WorkflowRuntimeSeam,
): TicketStartRuntime {
  return {
    ...createBaseWorkflowRuntime(env, seam),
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
    '  <issue-number-or-url>  Issue number (183, "#183") or GitHub issue URL',
    '                         Quote "#183" or pass 183 directly; shells strip unquoted # as a comment.',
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
    `Invalid issue reference: ${input}. Expected an issue number (183, "#183") or GitHub issue URL.`,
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
    throw new Error(
      `Missing issue number or URL. If you typed #183 unquoted, your shell treated it as a comment; pass 183 or "#183".\n\n${formatUsage()}`,
    );
  }

  return { issueInput, dryRun, noProject, help: false };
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
