import { accessSync, constants } from "node:fs";
import {
  assertBodyOrBodyFile,
  createBaseWorkflowRuntime,
  execGhViewJson,
  execOrThrow,
  extractOpenBlockerSummaries,
  isPositiveIntString,
  isRecord,
  parseJsonRecord,
  parseSubcommandHead,
  readOptionalTextFile,
  runWorkflowCli,
  runWorkflowCliMain,
  type WorkflowIoRuntime,
} from "../workflow-runtime/workflow-runtime";

export interface IssueHelperRuntime extends WorkflowIoRuntime {
  isReadableFile: (filePath: string) => boolean;
  readTextFile: (filePath: string) => string | null;
}

export type IssueType = "Feature" | "Task" | "Bug";
export type IssueCloseReason = "completed" | "not_planned";

export interface IssueCommentSummary {
  author: string;
  createdAt: string;
  body: string;
}

export interface IssueSnapshot {
  number: number;
  parent: { number: number; title: string } | null;
  parentAvailable: boolean;
  title: string;
  subIssues: Array<{ number: number; state: string; title: string }> | null;
  state: string;
  openBlockers: Array<{ number: number; title: string }> | null;
  url: string;
  labels: string[];
  assignees: string[];
  body: string;
  comments: IssueCommentSummary[];
}

interface ManifestIssueEntry {
  key?: string;
  title: string;
  issueType: IssueType;
  labels: string[];
  milestone?: string;
  body?: string;
  bodyFile?: string;
  parent?: number | string;
  blockedBy: Array<number | string>;
}

export interface BaseIssueMutation {
  issueNumber: number;
  dryRun: boolean;
  help: boolean;
}

export type IssueHelperCliOptions =
  | { command: "inspect"; issueNumber: number; help: boolean }
  | { command: "meta"; json: boolean; help: boolean }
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
  | (BaseIssueMutation & {
      command: "edit";
      title?: string;
      bodyFile?: string;
      addLabels: string[];
      removeLabels: string[];
      milestone?: string;
    })
  | (BaseIssueMutation & { command: "comment"; body: string; bodyFile: string })
  | (BaseIssueMutation & {
      command: "close";
      reason: IssueCloseReason;
      comment: string;
      commentFile: string;
    })
  | { command: "apply"; manifestFile: string; dryRun: boolean; help: boolean }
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
const VALID_CLOSE_REASONS = new Set<string>(["completed", "not_planned"]);
const MANIFEST_TOP_LEVEL_KEYS = new Set<string>(["issues"]);
const MANIFEST_ENTRY_KEYS = new Set<string>([
  "key",
  "title",
  "type",
  "labels",
  "milestone",
  "body",
  "bodyFile",
  "parent",
  "blockedBy",
]);
const DISALLOWED_TITLE_PREFIX =
  /^(\[Spec\]|\[Ticket\]|\[Slice\]|\[Bug\]|feat:|fix:|chore:|feat\(|fix\(|chore\()/;

function usageError(message: string): Error {
  return new Error(`${message} (run --help for usage)`);
}

function isIssueType(value: string): value is IssueType {
  return VALID_ISSUE_TYPES.has(value);
}

function isCloseReason(value: string): value is IssueCloseReason {
  return VALID_CLOSE_REASONS.has(value);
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
    "  bun run issue meta [--json]",
    "  bun run issue create --title <t> --type <Feature|Task|Bug> --label <l> [--label <l> ...] [--milestone <m>] --body-file <f> [--dry-run]",
    "  bun run issue edit <number> [--title <t>] [--body-file <f>] [--add-label <l> ...] [--remove-label <l> ...] [--milestone <m|none>] [--dry-run]",
    "  bun run issue comment <number> (--body <text> | --body-file <f>) [--dry-run]",
    "  bun run issue close <number> [--reason completed|not_planned] [--comment <text> | --comment-file <f>] [--dry-run]",
    "  bun run issue apply <manifest.json> [--dry-run]",
    "  bun run issue link-sub <parent> <child> [--dry-run]",
    "  bun run issue link-blocker <issue> <blocker> [--dry-run]",
    "",
    "apply manifest JSON schema:",
    '  { "issues": [ { key?, type, title, labels, body | bodyFile, parent?, blockedBy?, milestone? } ] }',
    "  required per entry: type (Feature|Task|Bug), title, labels (non-empty string[]), exactly one of body or bodyFile",
    "  optional per entry: key (string), parent (number|key), blockedBy ((number|key)[]), milestone (string)",
  ].join("\n");
}

function assertValidTitle(title: string): void {
  if (DISALLOWED_TITLE_PREFIX.test(title)) {
    throw new Error(
      `invalid title prefix (omit bracketed and Conventional Commit prefixes): ${title}`,
    );
  }
}

function parseIssueNumberArg(raw: string): number {
  if (!isPositiveIntString(raw)) {
    throw usageError(`invalid issue number: ${raw || "(missing)"}`);
  }
  return Number(raw);
}

function readNextFlagValue(argv: readonly string[], index: number): string {
  const val = argv[index + 1];
  if (val === undefined) {
    throw usageError(`missing value for ${argv[index] ?? "flag"}`);
  }
  return val;
}

function parseTextOrFileFlags(
  argv: readonly string[],
  textFlag: string,
  fileFlag: string,
): {
  text: string;
  file: string;
  hasText: boolean;
  hasFile: boolean;
  dryRun: boolean;
  rest: string[];
} {
  let text = "";
  let file = "";
  let hasText = false;
  let hasFile = false;
  let dryRun = false;
  const rest: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === textFlag) {
      text = readNextFlagValue(argv, i++);
      hasText = true;
    } else if (arg === fileFlag) {
      file = readNextFlagValue(argv, i++);
      hasFile = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else {
      rest.push(arg);
    }
  }

  if (hasText && hasFile) {
    throw new Error(`cannot pass both ${textFlag} and ${fileFlag}`);
  }
  return { text, file, hasText, hasFile, dryRun, rest };
}

function parseEditArgs(argv: readonly string[]): IssueHelperCliOptions {
  const issueNumber = parseIssueNumberArg(argv[0] ?? "");
  let title: string | undefined;
  let bodyFile: string | undefined;
  let milestone: string | undefined;
  let dryRun = false;
  const addLabels: string[] = [];
  const removeLabels: string[] = [];

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--title") {
      title = readNextFlagValue(argv, i++);
    } else if (arg === "--body-file") {
      bodyFile = readNextFlagValue(argv, i++);
    } else if (arg === "--add-label") {
      addLabels.push(readNextFlagValue(argv, i++));
    } else if (arg === "--remove-label") {
      removeLabels.push(readNextFlagValue(argv, i++));
    } else if (arg === "--milestone") {
      milestone = readNextFlagValue(argv, i++);
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else {
      throw usageError(`unknown flag for edit: ${arg}`);
    }
  }

  if (
    title === undefined &&
    bodyFile === undefined &&
    milestone === undefined &&
    addLabels.length === 0 &&
    removeLabels.length === 0
  ) {
    throw usageError(
      "edit requires at least one mutation flag (--title, --body-file, --add-label, --remove-label, or --milestone)",
    );
  }
  if (title !== undefined) {
    if (!title.trim()) {
      throw usageError("invalid --title: must be non-empty");
    }
    assertValidTitle(title);
  }

  return {
    command: "edit",
    issueNumber,
    title,
    bodyFile,
    addLabels,
    removeLabels,
    milestone,
    dryRun,
    help: false,
  };
}

function parseIssueTextArgs(
  argv: readonly string[],
  textFlag: string,
  fileFlag: string,
) {
  return {
    issueNumber: parseIssueNumberArg(argv[0] ?? ""),
    ...parseTextOrFileFlags(argv.slice(1), textFlag, fileFlag),
  };
}

function parseCommentArgs(argv: readonly string[]): IssueHelperCliOptions {
  const parsed = parseIssueTextArgs(argv, "--body", "--body-file");
  if (parsed.rest.length > 0) {
    throw usageError(`unknown argument for comment: ${parsed.rest.join(" ")}`);
  }
  assertBodyOrBodyFile(
    parsed.hasText,
    parsed.hasFile,
    parsed.text,
    () => "comment requires --body or --body-file (run --help for usage)",
  );
  return {
    command: "comment",
    issueNumber: parsed.issueNumber,
    body: parsed.text,
    bodyFile: parsed.file,
    dryRun: parsed.dryRun,
    help: false,
  };
}

function parseCloseArgs(argv: readonly string[]): IssueHelperCliOptions {
  const parsed = parseIssueTextArgs(argv, "--comment", "--comment-file");
  if (parsed.hasText && !parsed.text.trim()) {
    throw usageError("invalid --comment: must be non-empty");
  }
  let reason: IssueCloseReason = "completed";
  for (let i = 0; i < parsed.rest.length; i++) {
    const arg = parsed.rest[i] ?? "";
    if (arg === "--reason") {
      const value = readNextFlagValue(parsed.rest, i++);
      if (!isCloseReason(value)) {
        throw new Error(
          `invalid --reason: ${value} (expected completed or not_planned)`,
        );
      }
      reason = value;
    } else {
      throw usageError(`unknown flag for close: ${arg}`);
    }
  }
  return {
    command: "close",
    issueNumber: parsed.issueNumber,
    reason,
    comment: parsed.text,
    commentFile: parsed.file,
    dryRun: parsed.dryRun,
    help: false,
  };
}

function parseTrailingDryRun(
  rest: readonly string[],
  command: string,
): boolean {
  if (rest.length === 0) return false;
  if (rest.length === 1 && rest[0] === "--dry-run") return true;
  throw usageError(`unknown argument for ${command}: ${rest.join(" ")}`);
}

function parseApplyArgs(argv: readonly string[]): IssueHelperCliOptions {
  const manifestFile = argv[0] ?? "";
  if (!manifestFile || manifestFile.startsWith("-")) {
    throw usageError(
      `missing or invalid manifest path: ${manifestFile || "(missing)"}`,
    );
  }
  return {
    command: "apply",
    manifestFile,
    dryRun: parseTrailingDryRun(argv.slice(1), "apply"),
    help: false,
  };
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

  assertValidTitle(title);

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
  return {
    first: Number(firstRaw),
    second: Number(secondRaw),
    dryRun: parseTrailingDryRun(argv.slice(2), "link"),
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
    if (!numRaw) {
      throw usageError("missing issue number for inspect");
    }
    if (!isPositiveIntString(numRaw)) {
      throw usageError(`invalid issue number: ${numRaw}`);
    }
    if (rest.length !== 1) {
      throw usageError(
        `unexpected arguments for inspect: ${rest.slice(1).join(" ")}`,
      );
    }
    return { command: "inspect", issueNumber: Number(numRaw), help: false };
  }

  if (cmd === "meta") {
    if (rest.length === 0) return { command: "meta", json: false, help: false };
    if (rest.length === 1 && rest[0] === "--json") {
      return { command: "meta", json: true, help: false };
    }
    throw usageError(`unknown argument for meta: ${rest.join(" ")}`);
  }

  if (cmd === "create") {
    return parseCreateArgs(rest);
  }

  if (cmd === "edit") {
    return parseEditArgs(rest);
  }

  if (cmd === "comment") {
    return parseCommentArgs(rest);
  }

  if (cmd === "close") {
    return parseCloseArgs(rest);
  }

  if (cmd === "apply") {
    return parseApplyArgs(rest);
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

function extractIssueComments(raw: unknown): IssueCommentSummary[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.body !== "string") return [];
    const author =
      isRecord(entry.author) && typeof entry.author.login === "string"
        ? entry.author.login
        : "unknown";
    const createdAt =
      typeof entry.createdAt === "string" ? entry.createdAt : "";
    return [{ author, createdAt, body: entry.body }];
  });
}

function parseIssueListField(raw: unknown, field: string): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) =>
    isRecord(entry) && typeof entry[field] === "string" ? [entry[field]] : [],
  );
}

/**
 * Fetches an issue snapshot including body, comments, parent, sub-issues, and open blockers.
 *
 * @param runtime - Workflow IO runtime.
 * @param issueNumber - Issue number to fetch.
 * @returns Structured snapshot and whether all relation queries succeeded.
 */
export async function fetchIssueSnapshot(
  runtime: Pick<WorkflowIoRuntime, "exec" | "writeStderr">,
  issueNumber: number,
): Promise<{ snapshot: IssueSnapshot; failed: boolean }> {
  const issue = await execGhViewJson(
    runtime,
    "issue",
    issueNumber,
    "number,title,state,labels,assignees,url,body,comments",
  );
  if (
    typeof issue.number !== "number" ||
    typeof issue.state !== "string" ||
    typeof issue.title !== "string" ||
    typeof issue.url !== "string"
  ) {
    throw new Error("Unexpected JSON shape from gh issue view.");
  }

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

  let failed = false;
  let parent: { number: number; title: string } | null = null;
  let parentAvailable = true;
  if (parentRes.exitCode === 0) {
    const parsedParent: unknown = JSON.parse(parentRes.stdout);
    if (
      isRecord(parsedParent) &&
      typeof parsedParent.number === "number" &&
      typeof parsedParent.title === "string"
    ) {
      parent = { number: parsedParent.number, title: parsedParent.title };
    }
  } else if (!parentRes.stderr.includes("HTTP 404")) {
    if (parentRes.stderr.trim()) runtime.writeStderr(parentRes.stderr.trim());
    parentAvailable = false;
    failed = true;
  }

  const subIssues =
    subsRes.exitCode === 0
      ? parsePaginatedArray(subsRes.stdout).flatMap((s) =>
          typeof s.number === "number" &&
          typeof s.state === "string" &&
          typeof s.title === "string"
            ? [{ number: s.number, state: s.state, title: s.title }]
            : [],
        )
      : null;
  if (subIssues === null) failed = true;

  const openBlockers =
    blockersRes.exitCode === 0
      ? extractOpenBlockerSummaries(parsePaginatedArray(blockersRes.stdout))
      : null;
  if (openBlockers === null) failed = true;

  return {
    failed,
    snapshot: {
      number: issue.number,
      title: issue.title,
      state: issue.state,
      url: issue.url,
      labels: parseIssueListField(issue.labels, "name"),
      assignees: parseIssueListField(issue.assignees, "login"),
      body: typeof issue.body === "string" ? issue.body : "",
      comments: extractIssueComments(issue.comments),
      parent,
      parentAvailable,
      subIssues,
      openBlockers,
    },
  };
}

/**
 * Formats an {@link IssueSnapshot} into concise human-readable lines.
 *
 * @param snapshot - Fetched issue snapshot.
 * @returns Lines suitable for stdout output.
 */
export function formatIssueSnapshotLines(snapshot: IssueSnapshot): string[] {
  const parentLine = !snapshot.parentAvailable
    ? "Parent: (unavailable)"
    : snapshot.parent
      ? `Parent: #${snapshot.parent.number} ${snapshot.parent.title}`
      : "Parent: none";
  const subSection =
    snapshot.subIssues === null
      ? "Sub-issues:\n  (unavailable)"
      : `Sub-issues:\n${snapshot.subIssues.map((s) => `  - #${s.number} [${s.state}] ${s.title}`).join("\n") || "  (none)"}`;
  const blockerSection =
    snapshot.openBlockers === null
      ? "Open blockers:\n  (unavailable)"
      : `Open blockers:\n${snapshot.openBlockers.map((b) => `  - #${b.number} ${b.title}`).join("\n") || "  (none)"}`;
  const commentLines =
    snapshot.comments.length === 0
      ? "  (none)"
      : snapshot.comments
          .map(
            (c) =>
              `  - @${c.author} (${c.createdAt}):\n    ${c.body.replace(/\n/g, "\n    ")}`,
          )
          .join("\n");

  return [
    `Issue #${snapshot.number} [${snapshot.state}] ${snapshot.title}`,
    `URL: ${snapshot.url}`,
    `Labels: ${snapshot.labels.join(", ")}`,
    `Assignees: ${snapshot.assignees.join(", ")}`,
    parentLine,
    subSection,
    blockerSection,
    `Body:\n${snapshot.body || "(empty)"}`,
    `Comments (${snapshot.comments.length}):\n${commentLines}`,
  ];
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

  const { snapshot, failed } = await fetchIssueSnapshot(runtime, issueNumber);
  for (const line of formatIssueSnapshotLines(snapshot)) {
    runtime.writeStdout(line);
  }
  return failed ? 1 : 0;
}

async function runMeta(
  runtime: IssueHelperRuntime,
  jsonOutput: boolean,
): Promise<number> {
  const fetchPaginated = (endpoint: string, label: string) =>
    execOrThrow(runtime, "gh", ["api", "--paginate", endpoint], label);
  const [labelsRaw, milestonesRaw] = await Promise.all([
    fetchPaginated("repos/{owner}/{repo}/labels?per_page=100", "list labels"),
    fetchPaginated(
      "repos/{owner}/{repo}/milestones?state=open&per_page=100",
      "list open milestones",
    ),
  ]);

  const labels = parsePaginatedArray(labelsRaw).flatMap((l) =>
    typeof l.name === "string"
      ? [
          {
            name: l.name,
            color: typeof l.color === "string" ? l.color : "",
            description: typeof l.description === "string" ? l.description : "",
          },
        ]
      : [],
  );
  const milestones = parsePaginatedArray(milestonesRaw).flatMap((m) =>
    typeof m.number === "number" && typeof m.title === "string"
      ? [
          {
            number: m.number,
            title: m.title,
            state: typeof m.state === "string" ? m.state : "open",
            dueOn: typeof m.due_on === "string" ? m.due_on : null,
            description: typeof m.description === "string" ? m.description : "",
          },
        ]
      : [],
  );

  if (jsonOutput) {
    runtime.writeStdout(JSON.stringify({ labels, milestones }, null, 2));
    return 0;
  }

  const labelLines =
    labels
      .map((l) => `  - ${l.name}${l.description ? `: ${l.description}` : ""}`)
      .join("\n") || "  (none)";
  const milestoneLines =
    milestones
      .map(
        (m) =>
          `  - #${m.number} ${m.title}${m.dueOn ? ` (due ${m.dueOn})` : ""}`,
      )
      .join("\n") || "  (none)";
  runtime.writeStdout(`Labels (${labels.length}):\n${labelLines}`);
  runtime.writeStdout(
    `Open milestones (${milestones.length}):\n${milestoneLines}`,
  );
  return 0;
}

async function resolveMilestoneNumber(
  runtime: IssueHelperRuntime,
  milestone: string,
): Promise<number | null> {
  if (!milestone || milestone.toLowerCase() === "none") return null;
  if (isPositiveIntString(milestone)) return Number(milestone);
  const raw = await execOrThrow(
    runtime,
    "gh",
    [
      "api",
      "--paginate",
      "repos/{owner}/{repo}/milestones?state=open&per_page=100",
    ],
    "list open milestones",
  );
  const match = parsePaginatedArray(raw).find(
    (m) =>
      typeof m.number === "number" &&
      typeof m.title === "string" &&
      m.title.toLowerCase() === milestone.toLowerCase(),
  );
  if (!match || typeof match.number !== "number") {
    throw new Error(`milestone not found: ${milestone}`);
  }
  return match.number;
}

async function postIssueComment(
  runtime: IssueHelperRuntime,
  issueNumber: number,
  body: string,
  bodyFile: string,
  dryRun: boolean,
): Promise<number> {
  if (bodyFile) {
    const content = runtime.readTextFile(bodyFile);
    if (content === null) {
      runtime.writeStderr(`unreadable body file: ${bodyFile}`);
      return 1;
    }
    if (!content.trim()) {
      runtime.writeStderr(
        `invalid body file: ${bodyFile} is empty (run --help for usage)`,
      );
      return 2;
    }
  }
  const args = [
    "api",
    "--method",
    "POST",
    `repos/{owner}/{repo}/issues/${issueNumber}/comments`,
    ...(bodyFile ? ["-F", `body=@${bodyFile}`] : ["-f", `body=${body}`]),
  ];
  if (dryRun) {
    runtime.writeStdout(`[dry-run] gh ${args.join(" ")}`);
    return 0;
  }
  const raw = await execOrThrow(
    runtime,
    "gh",
    args,
    `comment on #${issueNumber}`,
  );
  const parsed = raw.trim() ? parseJsonRecord(raw) : null;
  const url =
    parsed && typeof parsed.html_url === "string" ? parsed.html_url : "";
  runtime.writeStdout(
    url
      ? `Commented on #${issueNumber}: ${url}`
      : `Commented on #${issueNumber}`,
  );
  return 0;
}

async function runEdit(
  runtime: IssueHelperRuntime,
  options: Extract<IssueHelperCliOptions, { command: "edit" }>,
): Promise<number> {
  if (options.bodyFile && !runtime.isReadableFile(options.bodyFile)) {
    runtime.writeStderr(`unreadable body file: ${options.bodyFile}`);
    return 1;
  }

  const hasPatch =
    options.title !== undefined ||
    options.bodyFile !== undefined ||
    options.milestone !== undefined;
  if (hasPatch) {
    const patchArgs = [
      "api",
      "--method",
      "PATCH",
      `repos/{owner}/{repo}/issues/${options.issueNumber}`,
    ];
    if (options.title !== undefined)
      patchArgs.push("-f", `title=${options.title}`);
    if (options.bodyFile !== undefined) {
      patchArgs.push("-F", `body=@${options.bodyFile}`);
    }
    if (options.milestone !== undefined) {
      const milestoneValue = await resolveMilestoneNumber(
        runtime,
        options.milestone,
      );
      patchArgs.push("-F", `milestone=${String(milestoneValue)}`);
    }
    if (options.dryRun) {
      runtime.writeStdout(`[dry-run] gh ${patchArgs.join(" ")}`);
    } else {
      await execOrThrow(
        runtime,
        "gh",
        patchArgs,
        `edit issue #${options.issueNumber}`,
      );
    }
  }

  if (options.addLabels.length > 0) {
    const addArgs = [
      "api",
      "--method",
      "POST",
      `repos/{owner}/{repo}/issues/${options.issueNumber}/labels`,
      ...options.addLabels.flatMap((label) => ["-f", `labels[]=${label}`]),
    ];
    if (options.dryRun) {
      runtime.writeStdout(`[dry-run] gh ${addArgs.join(" ")}`);
    } else {
      await execOrThrow(
        runtime,
        "gh",
        addArgs,
        `add labels on #${options.issueNumber}`,
      );
    }
  }

  await Promise.all(
    options.removeLabels.map(async (label) => {
      const delArgs = [
        "api",
        "--method",
        "DELETE",
        `repos/{owner}/{repo}/issues/${options.issueNumber}/labels/${encodeURIComponent(label)}`,
      ];
      if (options.dryRun) {
        runtime.writeStdout(`[dry-run] gh ${delArgs.join(" ")}`);
      } else {
        await execOrThrow(
          runtime,
          "gh",
          delArgs,
          `remove label ${label} from #${options.issueNumber}`,
        );
      }
    }),
  );

  if (!options.dryRun) {
    runtime.writeStdout(`Updated #${options.issueNumber}`);
  }
  return 0;
}

async function runClose(
  runtime: IssueHelperRuntime,
  options: Extract<IssueHelperCliOptions, { command: "close" }>,
): Promise<number> {
  if (options.comment || options.commentFile) {
    const commentCode = await postIssueComment(
      runtime,
      options.issueNumber,
      options.comment,
      options.commentFile,
      options.dryRun,
    );
    if (commentCode !== 0) return commentCode;
  }

  const closeArgs = [
    "api",
    "--method",
    "PATCH",
    `repos/{owner}/{repo}/issues/${options.issueNumber}`,
    "-f",
    "state=closed",
    "-f",
    `state_reason=${options.reason}`,
  ];
  if (options.dryRun) {
    runtime.writeStdout(`[dry-run] gh ${closeArgs.join(" ")}`);
    return 0;
  }
  await execOrThrow(
    runtime,
    "gh",
    closeArgs,
    `close issue #${options.issueNumber}`,
  );
  runtime.writeStdout(
    `Closed #${options.issueNumber} (reason=${options.reason})`,
  );
  return 0;
}

function parseIssueRef(value: unknown, field: string): number | string {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  throw new Error(
    `invalid manifest ${field}: expected positive integer or non-empty key`,
  );
}

function assertAllowedKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  context: string,
): void {
  const unknown = Object.keys(record).filter((k) => !allowed.has(k));
  if (unknown.length > 0) {
    throw new Error(
      `${context}: unrecognized field(s) ${unknown.join(", ")} (expected: ${[...allowed].join(", ")})`,
    );
  }
}

function parseManifestEntry(raw: unknown, index: number): ManifestIssueEntry {
  if (!isRecord(raw)) {
    throw new Error(`invalid manifest entry at index ${index}`);
  }
  assertAllowedKeys(
    raw,
    MANIFEST_ENTRY_KEYS,
    `invalid manifest entry at index ${index}`,
  );
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  const issueType = typeof raw.type === "string" ? raw.type : "";
  if (!title || !isIssueType(issueType)) {
    throw new Error(
      `invalid manifest entry ${index}: title and valid type are required`,
    );
  }
  assertValidTitle(title);

  if (
    !Array.isArray(raw.labels) ||
    raw.labels.length === 0 ||
    raw.labels.some((l) => typeof l !== "string" || !l.trim())
  ) {
    throw new Error(
      `invalid manifest entry "${title}": labels must be a non-empty array of non-empty strings`,
    );
  }
  const labels = raw.labels.map((l) => String(l).trim());

  const body = typeof raw.body === "string" ? raw.body : undefined;
  const bodyFile = typeof raw.bodyFile === "string" ? raw.bodyFile : undefined;
  if ((body === undefined) === (bodyFile === undefined)) {
    throw new Error(
      `invalid manifest entry "${title}": specify exactly one of body or bodyFile`,
    );
  }

  const key =
    typeof raw.key === "string" && raw.key.trim() ? raw.key.trim() : undefined;
  const milestone =
    typeof raw.milestone === "string" && raw.milestone.trim()
      ? raw.milestone.trim()
      : undefined;
  const parent =
    raw.parent !== undefined ? parseIssueRef(raw.parent, "parent") : undefined;
  if (raw.blockedBy !== undefined && !Array.isArray(raw.blockedBy)) {
    throw new Error(
      `invalid manifest entry "${title}": blockedBy must be an array of issue numbers or keys`,
    );
  }
  const blockedBy = Array.isArray(raw.blockedBy)
    ? raw.blockedBy.map((b) => parseIssueRef(b, "blockedBy"))
    : [];

  return {
    key,
    title,
    issueType,
    labels,
    milestone,
    body,
    bodyFile,
    parent,
    blockedBy,
  };
}

function parseAndValidateManifest(
  runtime: IssueHelperRuntime,
  manifestFile: string,
): ManifestIssueEntry[] {
  const rawText = runtime.readTextFile(manifestFile);
  if (rawText === null) {
    throw new Error(`unreadable manifest: ${manifestFile}`);
  }
  const parsed = parseJsonRecord(rawText);
  if (!parsed) {
    throw new Error("manifest must contain a non-empty issues array");
  }
  assertAllowedKeys(parsed, MANIFEST_TOP_LEVEL_KEYS, "invalid manifest");
  if (!Array.isArray(parsed.issues) || parsed.issues.length === 0) {
    throw new Error("manifest must contain a non-empty issues array");
  }

  const entries = parsed.issues.map(parseManifestEntry);
  const keys = new Set<string>();
  for (const entry of entries) {
    if (entry.bodyFile && !runtime.isReadableFile(entry.bodyFile)) {
      throw new Error(`unreadable body file: ${entry.bodyFile}`);
    }
    if (entry.key) {
      if (keys.has(entry.key)) {
        throw new Error(`duplicate key in manifest: ${entry.key}`);
      }
      keys.add(entry.key);
    }
  }
  for (const entry of entries) {
    if (typeof entry.parent === "string" && !keys.has(entry.parent)) {
      throw new Error(`unknown parent key in manifest: ${entry.parent}`);
    }
    for (const blocker of entry.blockedBy) {
      if (typeof blocker === "string" && !keys.has(blocker)) {
        throw new Error(`unknown blockedBy key in manifest: ${blocker}`);
      }
    }
  }
  return [
    ...entries.filter((e) => e.issueType === "Feature"),
    ...entries.filter((e) => e.issueType !== "Feature"),
  ];
}

async function resolveManifestTarget(
  runtime: IssueHelperRuntime,
  ref: number | string,
  createdByKey: Map<string, { number: number; dbId: string }>,
): Promise<{ number: number; dbId: string }> {
  if (typeof ref === "string") {
    const found = createdByKey.get(ref);
    if (!found) throw new Error(`missing created issue for key: ${ref}`);
    return found;
  }
  const dbId = (
    await execOrThrow(
      runtime,
      "gh",
      ["api", `repos/{owner}/{repo}/issues/${ref}`, "--jq", ".id"],
      `resolve db id for #${ref}`,
    )
  ).trim();
  return { number: ref, dbId };
}

async function runApply(
  runtime: IssueHelperRuntime,
  options: Extract<IssueHelperCliOptions, { command: "apply" }>,
): Promise<number> {
  const ordered = parseAndValidateManifest(runtime, options.manifestFile);
  if (options.dryRun) {
    for (const entry of ordered) {
      runtime.writeStdout(
        `[dry-run] create ${entry.issueType} "${entry.title}" labels=${entry.labels.join(",")}${entry.milestone ? ` milestone=${entry.milestone}` : ""}`,
      );
    }
    for (const entry of ordered) {
      if (entry.parent !== undefined) {
        runtime.writeStdout(
          `[dry-run] link sub_issues parent=${entry.parent} child=${entry.key ?? entry.title}`,
        );
      }
      for (const blocker of entry.blockedBy) {
        runtime.writeStdout(
          `[dry-run] link blocked_by issue=${entry.key ?? entry.title} blocker=${blocker}`,
        );
      }
    }
    return 0;
  }

  const uniqueMilestones = [
    ...new Set(ordered.flatMap((e) => (e.milestone ? [e.milestone] : []))),
  ];
  const resolvedMilestones = await Promise.all(
    uniqueMilestones.map(
      async (m) => [m, await resolveMilestoneNumber(runtime, m)] as const,
    ),
  );
  const milestoneCache = new Map<string, number | null>(resolvedMilestones);

  const createSingleEntry = async (
    entry: ManifestIssueEntry,
  ): Promise<{ entry: ManifestIssueEntry; number: number; dbId: string }> => {
    const args = [
      "api",
      "--method",
      "POST",
      "repos/{owner}/{repo}/issues",
      "-f",
      `title=${entry.title}`,
      ...(entry.bodyFile
        ? ["-F", `body=@${entry.bodyFile}`]
        : ["-f", `body=${entry.body ?? ""}`]),
      ...entry.labels.flatMap((label) => ["-f", `labels[]=${label}`]),
    ];
    const milestoneNum = entry.milestone
      ? milestoneCache.get(entry.milestone)
      : undefined;
    if (milestoneNum !== null && milestoneNum !== undefined) {
      args.push("-F", `milestone=${milestoneNum}`);
    }
    const raw = await execOrThrow(
      runtime,
      "gh",
      args,
      `create "${entry.title}"`,
    );
    const created = parseJsonRecord(raw);
    if (
      !created ||
      typeof created.number !== "number" ||
      typeof created.id !== "number"
    ) {
      throw new Error(`unexpected JSON from issue create for "${entry.title}"`);
    }
    const url = typeof created.html_url === "string" ? created.html_url : "";
    await execOrThrow(
      runtime,
      "gh",
      [
        "api",
        "--method",
        "PATCH",
        `repos/{owner}/{repo}/issues/${created.number}`,
        "-f",
        `type=${entry.issueType}`,
      ],
      `set type=${entry.issueType} on #${created.number}`,
    );
    runtime.writeStdout(
      `Created #${created.number} [${entry.issueType}]: ${url}`,
    );
    return { entry, number: created.number, dbId: String(created.id) };
  };

  // Create Specs (Feature) before child Tickets so hierarchy order is deterministic.
  const specEntries = ordered.filter((e) => e.issueType === "Feature");
  const childEntries = ordered.filter((e) => e.issueType !== "Feature");
  const createdSpecs = await Promise.all(specEntries.map(createSingleEntry));
  const createdChildren = await Promise.all(
    childEntries.map(createSingleEntry),
  );
  const createdRecords = [...createdSpecs, ...createdChildren];
  const createdByKey = new Map<string, { number: number; dbId: string }>();
  for (const record of createdRecords) {
    if (record.entry.key) {
      createdByKey.set(record.entry.key, {
        number: record.number,
        dbId: record.dbId,
      });
    }
  }

  const linkManifestEdge = async (
    targetRef: number | string,
    buildCall: (target: { number: number; dbId: string }) => {
      args: string[];
      label: string;
      message: string;
    },
  ): Promise<void> => {
    const target = await resolveManifestTarget(
      runtime,
      targetRef,
      createdByKey,
    );
    const call = buildCall(target);
    await execOrThrow(runtime, "gh", call.args, call.label);
    runtime.writeStdout(call.message);
  };

  const linkTasks: Array<Promise<void>> = [];
  for (const record of createdRecords) {
    if (record.entry.parent !== undefined) {
      linkTasks.push(
        linkManifestEdge(record.entry.parent, (parent) => ({
          args: [
            "api",
            "--method",
            "POST",
            `repos/{owner}/{repo}/issues/${parent.number}/sub_issues`,
            "-F",
            `sub_issue_id=${record.dbId}`,
          ],
          label: `link #${record.number} as sub-issue of #${parent.number}`,
          message: `Linked #${record.number} as sub-issue of #${parent.number}`,
        })),
      );
    }
    for (const blockerRef of record.entry.blockedBy) {
      linkTasks.push(
        linkManifestEdge(blockerRef, (blocker) => ({
          args: [
            "api",
            "--method",
            "POST",
            `repos/{owner}/{repo}/issues/${record.number}/dependencies/blocked_by`,
            "-F",
            `issue_id=${blocker.dbId}`,
          ],
          label: `link #${record.number} as blocked by #${blocker.number}`,
          message: `Linked #${record.number} as blocked by #${blocker.number}`,
        })),
      );
    }
  }
  await Promise.all(linkTasks);

  return 0;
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
  let resolvedMilestone: number | null = null;
  if (options.milestone) {
    resolvedMilestone = await resolveMilestoneNumber(
      runtime,
      options.milestone,
    );
    if (resolvedMilestone !== null) {
      createArgs.push("--milestone", options.milestone);
    }
  }

  if (options.dryRun) {
    if (options.milestone) {
      runtime.writeStdout(
        `[dry-run] milestone: ${resolvedMilestone === null ? "none (cleared)" : `#${resolvedMilestone}`}`,
      );
    }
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
        case "meta":
          return runMeta(runtime, options.json);
        case "create":
          return runCreate(runtime, options);
        case "edit":
          return runEdit(runtime, options);
        case "comment":
          return postIssueComment(
            runtime,
            options.issueNumber,
            options.body,
            options.bodyFile,
            options.dryRun,
          );
        case "close":
          return runClose(runtime, options);
        case "apply":
          return runApply(runtime, options);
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
    readTextFile: readOptionalTextFile,
  };
}

void runWorkflowCliMain(
  import.meta.main,
  runIssueHelperCli,
  createDefaultRuntime,
);
