import { accessSync, constants } from "node:fs";
import {
  createBaseWorkflowRuntime,
  execGhViewJson,
  execOrThrow,
  isPositiveIntString,
  isRecord,
  parseJsonRecord,
  parseSubcommandHead,
  runWorkflowCli,
  runWorkflowCliMain,
  type WorkflowIoRuntime,
} from "../workflow-runtime/workflow-runtime";

export interface IssueHelperRuntime extends WorkflowIoRuntime {
  isReadableFile: (filePath: string) => boolean;
}

export type IssueType = "Feature" | "Task" | "Bug";

export type IssueHelperCliOptions =
  | { command: "inspect"; issueNumber: number; help: boolean }
  | {
      command: "create";
      title: string;
      issueType: IssueType;
      labels: string[];
      milestone: string;
      bodyFile: string;
      dryRun: boolean;
      help: boolean;
    }
  | {
      command: "link-sub";
      parent: number;
      child: number;
      dryRun: boolean;
      help: boolean;
    }
  | {
      command: "link-blocker";
      issue: number;
      blocker: number;
      dryRun: boolean;
      help: boolean;
    };

const VALID_ISSUE_TYPES = new Set<string>(["Feature", "Task", "Bug"]);
const DISALLOWED_TITLE_PREFIX =
  /^(\[Spec\]|\[Ticket\]|\[Slice\]|\[Bug\]|feat:|fix:|chore:|feat\(|fix\(|chore\()/;

function isIssueType(value: string): value is IssueType {
  return VALID_ISSUE_TYPES.has(value);
}

/**
 * Formats CLI usage instructions for `issue-helper.ts`.
 *
 * @returns Help text shown for `--help` and invalid-argument errors.
 */
export function formatIssueHelperUsage(): string {
  return [
    "usage:",
    "  bun run issue inspect <number>",
    "  bun run issue create --title <t> --type <Feature|Task|Bug> --label <l> [--label <l> ...] [--milestone <m>] --body-file <f> [--dry-run]",
    "  bun run issue link-sub <parent> <child> [--dry-run]",
    "  bun run issue link-blocker <issue> <blocker> [--dry-run]",
  ].join("\n");
}

function parseCreateArgs(argv: readonly string[]): IssueHelperCliOptions {
  let title = "";
  let issueType = "";
  let milestone = "";
  let bodyFile = "";
  let dryRun = false;
  const labels: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--title") {
      title = argv[++i] ?? "";
    } else if (arg === "--type") {
      issueType = argv[++i] ?? "";
    } else if (arg === "--label") {
      labels.push(argv[++i] ?? "");
    } else if (arg === "--milestone") {
      milestone = argv[++i] ?? "";
    } else if (arg === "--body-file") {
      bodyFile = argv[++i] ?? "";
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else {
      throw new Error(formatIssueHelperUsage());
    }
  }

  if (
    !title ||
    !issueType ||
    !bodyFile ||
    labels.length === 0 ||
    labels.some((l) => !l)
  ) {
    throw new Error(formatIssueHelperUsage());
  }

  if (!isIssueType(issueType)) {
    throw new Error(
      `invalid --type: ${issueType} (expected Feature, Task, or Bug)`,
    );
  }

  if (DISALLOWED_TITLE_PREFIX.test(title)) {
    throw new Error(
      `invalid title prefix (omit bracketed and Conventional Commit prefixes): ${title}`,
    );
  }

  return {
    command: "create",
    title,
    issueType,
    labels,
    milestone,
    bodyFile,
    dryRun,
    help: false,
  };
}

function parseLinkPairArgs(argv: readonly string[]): {
  first: number;
  second: number;
  dryRun: boolean;
} {
  const firstRaw = argv[0] ?? "";
  const secondRaw = argv[1] ?? "";
  if (!isPositiveIntString(firstRaw) || !isPositiveIntString(secondRaw)) {
    throw new Error(formatIssueHelperUsage());
  }
  const rest = argv.slice(2);
  let dryRun = false;
  if (rest.length === 1 && rest[0] === "--dry-run") {
    dryRun = true;
  } else if (rest.length > 0) {
    throw new Error(formatIssueHelperUsage());
  }
  return {
    first: Number(firstRaw),
    second: Number(secondRaw),
    dryRun,
  };
}

/**
 * Parses CLI arguments for `issue-helper.ts`.
 *
 * @param argv - Argument list excluding executable and script path.
 * @returns Normalized {@link IssueHelperCliOptions}.
 * @throws When subcommands, flags, or positional arguments are invalid.
 */
export function parseIssueHelperArgs(
  argv: readonly string[],
): IssueHelperCliOptions {
  const { cmd, rest, help } = parseSubcommandHead(argv, formatIssueHelperUsage);
  if (help) {
    return { command: "inspect", issueNumber: 0, help: true };
  }

  if (cmd === "inspect") {
    const numRaw = rest[0] ?? "";
    if (!isPositiveIntString(numRaw) || rest.length !== 1) {
      throw new Error(formatIssueHelperUsage());
    }
    return { command: "inspect", issueNumber: Number(numRaw), help: false };
  }

  if (cmd === "create") {
    return parseCreateArgs(rest);
  }

  if (cmd === "link-sub") {
    const pair = parseLinkPairArgs(rest);
    return {
      command: "link-sub",
      parent: pair.first,
      child: pair.second,
      dryRun: pair.dryRun,
      help: false,
    };
  }

  if (cmd === "link-blocker") {
    const pair = parseLinkPairArgs(rest);
    return {
      command: "link-blocker",
      issue: pair.first,
      blocker: pair.second,
      dryRun: pair.dryRun,
      help: false,
    };
  }

  throw new Error(formatIssueHelperUsage());
}

function parsePaginatedArray(raw: string): Record<string, unknown>[] {
  const items: Record<string, unknown>[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (isRecord(entry)) items.push(entry);
      }
    } else if (isRecord(parsed)) {
      items.push(parsed);
    }
  }
  return items;
}

function joinFieldValues(raw: unknown, field: string): string {
  if (!Array.isArray(raw)) return "";
  return raw
    .flatMap((entry) =>
      isRecord(entry) && typeof entry[field] === "string" ? [entry[field]] : [],
    )
    .join(", ");
}

function formatApiListSection(
  runtime: IssueHelperRuntime,
  heading: string,
  res: { exitCode: number; stdout: string },
  formatItem: (item: Record<string, unknown>) => string | null,
): boolean {
  if (res.exitCode !== 0) {
    runtime.writeStdout(`${heading}:\n  (unavailable)`);
    return false;
  }
  const lines = parsePaginatedArray(res.stdout).flatMap((item) => {
    const formatted = formatItem(item);
    return formatted ? [formatted] : [];
  });
  runtime.writeStdout(`${heading}:\n${lines.join("\n") || "  (none)"}`);
  return true;
}

async function runInspect(
  runtime: IssueHelperRuntime,
  issueNumber: number,
): Promise<number> {
  const prRes = await runtime.exec("gh", [
    "pr",
    "view",
    String(issueNumber),
    "--json",
    "number,title,state,url",
  ]);
  if (prRes.exitCode === 0) {
    const pr = parseJsonRecord(prRes.stdout);
    if (
      pr &&
      typeof pr.number === "number" &&
      typeof pr.state === "string" &&
      typeof pr.title === "string" &&
      typeof pr.url === "string"
    ) {
      runtime.writeStdout(`PR #${pr.number} [${pr.state}] ${pr.title}`);
      runtime.writeStdout(`URL: ${pr.url}`);
      return 0;
    }
  }

  const issue = await execGhViewJson(
    runtime,
    "issue",
    issueNumber,
    "number,title,state,labels,assignees,url",
  );
  if (
    typeof issue.number !== "number" ||
    typeof issue.state !== "string" ||
    typeof issue.title !== "string" ||
    typeof issue.url !== "string"
  ) {
    throw new Error("Unexpected JSON shape from gh issue view.");
  }

  runtime.writeStdout(`Issue #${issue.number} [${issue.state}] ${issue.title}`);
  runtime.writeStdout(`URL: ${issue.url}`);
  runtime.writeStdout(`Labels: ${joinFieldValues(issue.labels, "name")}`);
  runtime.writeStdout(
    `Assignees: ${joinFieldValues(issue.assignees, "login")}`,
  );

  const [parentRes, subsRes, blockersRes] = await Promise.all([
    runtime.exec("gh", [
      "api",
      `repos/{owner}/{repo}/issues/${issueNumber}/parent`,
    ]),
    runtime.exec("gh", [
      "api",
      "--paginate",
      `repos/{owner}/{repo}/issues/${issueNumber}/sub_issues`,
    ]),
    runtime.exec("gh", [
      "api",
      "--paginate",
      `repos/{owner}/{repo}/issues/${issueNumber}/dependencies/blocked_by`,
    ]),
  ]);

  let inspectFailed = false;

  if (parentRes.exitCode === 0) {
    const parent: unknown = JSON.parse(parentRes.stdout);
    const parentLine =
      isRecord(parent) &&
      typeof parent.number === "number" &&
      typeof parent.title === "string"
        ? `#${parent.number} ${parent.title}`
        : "";
    runtime.writeStdout(`Parent: ${parentLine || "none"}`);
  } else if (parentRes.stderr.includes("HTTP 404")) {
    runtime.writeStdout("Parent: none");
  } else {
    if (parentRes.stderr.trim()) runtime.writeStderr(parentRes.stderr.trim());
    runtime.writeStdout("Parent: (unavailable)");
    inspectFailed = true;
  }

  const subsOk = formatApiListSection(runtime, "Sub-issues", subsRes, (s) =>
    typeof s.number === "number" &&
    typeof s.state === "string" &&
    typeof s.title === "string"
      ? `  - #${s.number} [${s.state}] ${s.title}`
      : null,
  );
  if (!subsOk) inspectFailed = true;

  const blockersOk = formatApiListSection(
    runtime,
    "Open blockers",
    blockersRes,
    (b) =>
      typeof b.number === "number" &&
      typeof b.title === "string" &&
      typeof b.state === "string" &&
      b.state.toLowerCase() === "open"
        ? `  - #${b.number} ${b.title}`
        : null,
  );
  if (!blockersOk) inspectFailed = true;

  return inspectFailed ? 1 : 0;
}

async function runCreate(
  runtime: IssueHelperRuntime,
  options: Extract<IssueHelperCliOptions, { command: "create" }>,
): Promise<number> {
  if (!runtime.isReadableFile(options.bodyFile)) {
    runtime.writeStderr(`unreadable body file: ${options.bodyFile}`);
    return 1;
  }

  const createArgs = [
    "issue",
    "create",
    "--title",
    options.title,
    "--body-file",
    options.bodyFile,
  ];
  for (const label of options.labels) {
    createArgs.push("--label", label);
  }
  if (options.milestone) {
    createArgs.push("--milestone", options.milestone);
  }

  if (options.dryRun) {
    runtime.writeStdout(`[dry-run] gh ${createArgs.join(" ")}`);
    runtime.writeStdout(
      `[dry-run] gh api --method PATCH repos/{owner}/{repo}/issues/<new-number> -f type=${options.issueType}`,
    );
    return 0;
  }

  const url = (
    await execOrThrow(runtime, "gh", createArgs, "gh issue create")
  ).trim();
  const newNum = url.split("/").pop() ?? "";
  runtime.writeStdout(`Created #${newNum}: ${url}`);

  const patchRes = await runtime.exec("gh", [
    "api",
    "--method",
    "PATCH",
    `repos/{owner}/{repo}/issues/${newNum}`,
    "-f",
    `type=${options.issueType}`,
  ]);
  if (patchRes.exitCode !== 0) {
    runtime.writeStderr(
      `failed to set native type=${options.issueType} on #${newNum}; do not re-run create; run: gh api --method PATCH repos/{owner}/{repo}/issues/${newNum} -f type=${options.issueType}`,
    );
    return 1;
  }

  runtime.writeStdout(`Set type=${options.issueType} on #${newNum}`);
  return 0;
}

async function linkIssueRelation(
  runtime: IssueHelperRuntime,
  options: {
    targetIssue: number;
    linkedIssue: number;
    endpointSuffix: "sub_issues" | "dependencies/blocked_by";
    payloadField: "sub_issue_id" | "issue_id";
    successMessage: string;
    dryRun: boolean;
  },
): Promise<number> {
  if (options.dryRun) {
    runtime.writeStdout(
      `[dry-run] resolve db id for #${options.linkedIssue} and POST repos/{owner}/{repo}/issues/${options.targetIssue}/${options.endpointSuffix}`,
    );
    return 0;
  }

  const dbId = (
    await execOrThrow(
      runtime,
      "gh",
      [
        "api",
        `repos/{owner}/{repo}/issues/${options.linkedIssue}`,
        "--jq",
        ".id",
      ],
      `resolve db id for #${options.linkedIssue}`,
    )
  ).trim();

  await execOrThrow(
    runtime,
    "gh",
    [
      "api",
      "--method",
      "POST",
      `repos/{owner}/{repo}/issues/${options.targetIssue}/${options.endpointSuffix}`,
      "-F",
      `${options.payloadField}=${dbId}`,
    ],
    `link #${options.linkedIssue} to #${options.targetIssue}`,
  );
  runtime.writeStdout(options.successMessage);
  return 0;
}

/**
 * Runs the `issue-helper` CLI workflow.
 *
 * @param argv - CLI arguments excluding executable and script path.
 * @param runtime - Injectable workflow IO runtime.
 * @returns Exit code (`0` success, `1` runtime failure, `2` usage error).
 */
export async function runIssueHelperCli(
  argv: readonly string[],
  runtime: IssueHelperRuntime,
): Promise<number> {
  return runWorkflowCli(
    argv,
    runtime,
    parseIssueHelperArgs,
    formatIssueHelperUsage,
    async (options) => {
      switch (options.command) {
        case "inspect":
          return runInspect(runtime, options.issueNumber);
        case "create":
          return runCreate(runtime, options);
        case "link-sub":
          return linkIssueRelation(runtime, {
            targetIssue: options.parent,
            linkedIssue: options.child,
            endpointSuffix: "sub_issues",
            payloadField: "sub_issue_id",
            successMessage: `Linked #${options.child} as sub-issue of #${options.parent}`,
            dryRun: options.dryRun,
          });
        case "link-blocker":
          return linkIssueRelation(runtime, {
            targetIssue: options.issue,
            linkedIssue: options.blocker,
            endpointSuffix: "dependencies/blocked_by",
            payloadField: "issue_id",
            successMessage: `Linked #${options.issue} as blocked by #${options.blocker}`,
            dryRun: options.dryRun,
          });
      }
    },
    { catchExecutionErrors: true },
  );
}

function checkReadableFile(filePath: string): boolean {
  try {
    accessSync(filePath, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds the default Bun/Node production runtime for `issue-helper.ts`.
 *
 * @param env - Optional environment map override for testing.
 * @returns Production {@link IssueHelperRuntime}.
 */
export function createDefaultRuntime(
  env: Record<string, string | undefined> = process.env,
): IssueHelperRuntime {
  return {
    ...createBaseWorkflowRuntime(env),
    isReadableFile: checkReadableFile,
  };
}

void runWorkflowCliMain(
  import.meta.main,
  runIssueHelperCli,
  createDefaultRuntime,
);
