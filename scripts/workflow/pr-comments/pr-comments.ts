import { readFileSync } from "node:fs";
import {
  createBaseWorkflowRuntime,
  execGhViewJson,
  execOrThrow,
  isPositiveIntString,
  isRecord,
  parseReviewThreadPages,
  parseSubcommandHead,
  runWorkflowCli,
  runWorkflowCliMain,
  type WorkflowIoRuntime,
} from "../workflow-runtime/workflow-runtime";

export interface PrCommentsRuntime extends WorkflowIoRuntime {
  readTextFile: (filePath: string) => string | null;
}

export type PrCommentsCliOptions =
  | { command: "list"; prNumber: number | null; help: boolean }
  | {
      command: "reply";
      prNumber: number;
      commentId: number;
      body: string;
      bodyFile: string;
      allowUnpushed: boolean;
      dryRun: boolean;
      help: boolean;
    };

const LIST_THREADS_QUERY = `
query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $pr) {
      author { login }
      reviewThreads(first: 100, after: $endCursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line originalLine
          comments(first: 100) {
            pageInfo { hasNextPage endCursor }
            nodes { databaseId author { login } body createdAt }
          }
        }
      }
    }
  }
}`;

const THREAD_COMMENTS_PAGE_QUERY = `
query($threadId: ID!, $cursor: String) {
  node(id: $threadId) {
    ... on PullRequestReviewThread {
      comments(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { databaseId author { login } body createdAt }
      }
    }
  }
}`;

/**
 * Formats CLI usage instructions for `pr-comments.ts`.
 *
 * @returns Help text shown for `--help` and invalid-argument errors.
 */
export function formatPrCommentsUsage(): string {
  return [
    "usage:",
    "  bun run pr:comments list [pr-number]",
    "  bun run pr:comments reply <pr-number> <comment-db-id> (--body <text> | --body-file <file>) [--allow-unpushed] [--dry-run]",
  ].join("\n");
}

function parseReplyArgs(argv: readonly string[]): PrCommentsCliOptions {
  const prRaw = argv[0] ?? "";
  const commentRaw = argv[1] ?? "";
  if (!isPositiveIntString(prRaw) || !/^[0-9]+$/.test(commentRaw)) {
    throw new Error(formatPrCommentsUsage());
  }

  let body = "";
  let bodyFile = "";
  let hasBody = false;
  let hasBodyFile = false;
  let allowUnpushed = false;
  let dryRun = false;

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--body") {
      if (i + 1 >= argv.length) throw new Error(formatPrCommentsUsage());
      body = argv[++i] ?? "";
      hasBody = true;
    } else if (arg === "--body-file") {
      if (i + 1 >= argv.length) throw new Error(formatPrCommentsUsage());
      bodyFile = argv[++i] ?? "";
      hasBodyFile = true;
    } else if (arg === "--allow-unpushed") {
      allowUnpushed = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else {
      throw new Error(formatPrCommentsUsage());
    }
  }

  if (hasBody && hasBodyFile) {
    throw new Error("cannot pass both --body and --body-file");
  }
  if (!hasBody && !hasBodyFile) {
    throw new Error(formatPrCommentsUsage());
  }
  if (hasBody && !body) {
    throw new Error(formatPrCommentsUsage());
  }

  return {
    command: "reply",
    prNumber: Number(prRaw),
    commentId: Number(commentRaw),
    body,
    bodyFile,
    allowUnpushed,
    dryRun,
    help: false,
  };
}

/**
 * Parses CLI arguments for `pr-comments.ts`.
 *
 * @param argv - Argument list excluding executable and script path.
 * @returns Normalized {@link PrCommentsCliOptions}.
 * @throws When subcommands, flags, or arguments are invalid.
 */
export function parsePrCommentsArgs(
  argv: readonly string[],
): PrCommentsCliOptions {
  const { cmd, rest, help } = parseSubcommandHead(argv, formatPrCommentsUsage);
  if (help) {
    return { command: "list", prNumber: null, help: true };
  }

  if (cmd === "list") {
    if (rest.length === 0) {
      return { command: "list", prNumber: null, help: false };
    }
    const prRaw = rest[0] ?? "";
    if (rest.length > 1 || !isPositiveIntString(prRaw)) {
      throw new Error(formatPrCommentsUsage());
    }
    return { command: "list", prNumber: Number(prRaw), help: false };
  }

  if (cmd === "reply") {
    return parseReplyArgs(rest);
  }

  throw new Error(formatPrCommentsUsage());
}

function getCommentAuthorLogin(comment: Record<string, unknown>): string {
  return isRecord(comment.author) && typeof comment.author.login === "string"
    ? comment.author.login
    : "unknown";
}

function formatCommentEntry(comment: Record<string, unknown>): string {
  const dbId = typeof comment.databaseId === "number" ? comment.databaseId : 0;
  const login = getCommentAuthorLogin(comment);
  const createdAt =
    typeof comment.createdAt === "string" ? comment.createdAt : "";
  const body =
    typeof comment.body === "string"
      ? comment.body.replace(/\n/g, "\n    ")
      : "";
  return `  [dbId=${dbId}] @${login} (${createdAt}):\n    ${body}`;
}

async function fetchRemainingThreadComments(
  runtime: PrCommentsRuntime,
  threadId: string,
  hasNext: boolean,
  cursor: string,
): Promise<Record<string, unknown>[]> {
  if (!hasNext || !threadId || !cursor) return [];

  const raw = await execOrThrow(
    runtime,
    "gh",
    [
      "api",
      "graphql",
      "-F",
      `threadId=${threadId}`,
      "-F",
      `cursor=${cursor}`,
      "-f",
      `query=${THREAD_COMMENTS_PAGE_QUERY}`,
    ],
    `paginate review thread ${threadId}`,
  );
  const parsed: unknown = JSON.parse(raw);
  const comments =
    isRecord(parsed) &&
    isRecord(parsed.data) &&
    isRecord(parsed.data.node) &&
    isRecord(parsed.data.node.comments)
      ? parsed.data.node.comments
      : null;
  if (!comments) return [];

  const nodes = Array.isArray(comments.nodes)
    ? comments.nodes.filter(isRecord)
    : [];
  const pageInfo = isRecord(comments.pageInfo) ? comments.pageInfo : null;
  const nextHasNext = pageInfo?.hasNextPage === true;
  const nextCursor =
    typeof pageInfo?.endCursor === "string" ? pageInfo.endCursor : "";

  const rest = await fetchRemainingThreadComments(
    runtime,
    threadId,
    nextHasNext,
    nextCursor,
  );
  return [...nodes, ...rest];
}

function formatReviewSummaries(rawJson: string): string[] {
  const parsed: unknown = JSON.parse(rawJson);
  if (!isRecord(parsed) || !Array.isArray(parsed.reviews)) return [];
  return parsed.reviews.flatMap((review) => {
    if (!isRecord(review) || typeof review.body !== "string") return [];
    if (!review.body.trim()) return [];
    const state = typeof review.state === "string" ? review.state : "";
    const login = getCommentAuthorLogin(review);
    const submittedAt =
      typeof review.submittedAt === "string" ? review.submittedAt : "";
    return [
      `[${state}] @${login} (${submittedAt}):\n  ${review.body.replace(/\n/g, "\n  ")}`,
    ];
  });
}

async function resolvePrNumber(
  runtime: PrCommentsRuntime,
  prNumber: number | null,
): Promise<number> {
  if (prNumber !== null) return prNumber;
  const branch = (
    await execOrThrow(
      runtime,
      "git",
      ["branch", "--show-current"],
      "git branch --show-current",
    )
  ).trim();
  const listRaw = await execOrThrow(
    runtime,
    "gh",
    [
      "pr",
      "list",
      "--head",
      branch,
      "--state",
      "open",
      "--json",
      "number",
      "--jq",
      ".[0].number // empty",
    ],
    `gh pr list for branch ${branch}`,
  );
  const resolved = Number(listRaw.trim());
  if (!Number.isInteger(resolved) || resolved < 1) {
    throw new Error(`no open pull request found for branch: ${branch}`);
  }
  return resolved;
}

async function formatUnresolvedThread(
  runtime: PrCommentsRuntime,
  thread: Record<string, unknown>,
  prAuthor: string,
): Promise<{ isAwaiting: boolean; block: string }> {
  const threadId = typeof thread.id === "string" ? thread.id : "";
  const commentsObj = isRecord(thread.comments) ? thread.comments : null;
  const initialNodes =
    commentsObj && Array.isArray(commentsObj.nodes)
      ? commentsObj.nodes.filter(isRecord)
      : [];
  const pageInfo =
    commentsObj && isRecord(commentsObj.pageInfo) ? commentsObj.pageInfo : null;
  const extraNodes = await fetchRemainingThreadComments(
    runtime,
    threadId,
    pageInfo?.hasNextPage === true,
    typeof pageInfo?.endCursor === "string" ? pageInfo.endCursor : "",
  );
  const allComments = [...initialNodes, ...extraNodes];
  const lastComment = allComments[allComments.length - 1];
  const lastAuthor = lastComment
    ? getCommentAuthorLogin(lastComment).toLowerCase()
    : "";

  const isAwaiting = prAuthor.length > 0 && lastAuthor === prAuthor;
  const status = isAwaiting ? "awaiting-reviewer" : "needs-reply";
  const outdatedTag = thread.isOutdated === true ? " [outdated]" : "";
  const path = typeof thread.path === "string" ? thread.path : "";
  const lineNum =
    typeof thread.line === "number"
      ? thread.line
      : typeof thread.originalLine === "number"
        ? thread.originalLine
        : "file";
  const formattedComments = allComments.map(formatCommentEntry).join("\n");
  return {
    isAwaiting,
    block: `Thread [${status}]${outdatedTag} ${path}:${lineNum}\n${formattedComments}`,
  };
}

async function runList(
  runtime: PrCommentsRuntime,
  requestedPr: number | null,
): Promise<number> {
  const pr = await resolvePrNumber(runtime, requestedPr);
  const [threadsRaw, reviewsRaw] = await Promise.all([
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
        `query=${LIST_THREADS_QUERY}`,
      ],
      `gh api graphql reviewThreads for PR #${pr}`,
    ),
    execOrThrow(
      runtime,
      "gh",
      ["pr", "view", String(pr), "--json", "reviews"],
      `gh pr view #${pr} --json reviews`,
    ),
  ]);

  const pages = parseReviewThreadPages(threadsRaw);
  const prAuthor = pages[0]?.prAuthor ?? "";
  const unresolvedThreads = pages.flatMap((page) =>
    page.nodes.filter((node) => node.isResolved === false),
  );

  const formattedThreads = await Promise.all(
    unresolvedThreads.map((thread) =>
      formatUnresolvedThread(runtime, thread, prAuthor),
    ),
  );

  const awaitingReviewerCount = formattedThreads.filter(
    (t) => t.isAwaiting,
  ).length;
  const needsReplyCount = formattedThreads.length - awaitingReviewerCount;

  runtime.writeStdout(
    `=== PR #${pr} Unresolved Threads (${unresolvedThreads.length} total: ${needsReplyCount} needs-reply, ${awaitingReviewerCount} awaiting-reviewer) ===`,
  );
  runtime.writeStdout(
    formattedThreads.length > 0
      ? formattedThreads.map((t) => t.block).join("\n")
      : "(none)",
  );

  const reviewsOut = formatReviewSummaries(reviewsRaw);
  if (reviewsOut.length > 0) {
    runtime.writeStdout(
      `\n=== Top-Level Review Summaries ===\n${reviewsOut.join("\n")}`,
    );
  }

  return 0;
}

async function verifyRemoteHeadMatches(
  runtime: PrCommentsRuntime,
  prNumber: number,
): Promise<void> {
  const parsed = await execGhViewJson(
    runtime,
    "pr",
    prNumber,
    "headRefName,headRefOid",
  );
  if (
    typeof parsed.headRefName !== "string" ||
    typeof parsed.headRefOid !== "string"
  ) {
    throw new Error("Unexpected JSON shape from gh pr view.");
  }

  const branchRes = await runtime.exec("git", ["branch", "--show-current"]);
  const currentBranch = branchRes.exitCode === 0 ? branchRes.stdout.trim() : "";

  if (currentBranch === parsed.headRefName) {
    const localHead = (
      await execOrThrow(runtime, "git", ["rev-parse", "HEAD"], "git rev-parse")
    ).trim();
    if (localHead !== parsed.headRefOid) {
      throw new Error(
        `refusing: local HEAD (${localHead.slice(0, 7)}) does not match PR #${prNumber} remote head (${parsed.headRefOid.slice(0, 7)}) on ${parsed.headRefName}; push first or pass --allow-unpushed`,
      );
    }
    return;
  }

  const refName = `refs/heads/${parsed.headRefName}`;
  const hasRef = await runtime.exec("git", [
    "show-ref",
    "--verify",
    "--quiet",
    refName,
  ]);
  if (hasRef.exitCode === 0) {
    const branchHead = (
      await execOrThrow(
        runtime,
        "git",
        ["rev-parse", refName],
        `git rev-parse ${refName}`,
      )
    ).trim();
    if (branchHead !== parsed.headRefOid) {
      throw new Error(
        `refusing: local branch ${parsed.headRefName} (${branchHead.slice(0, 7)}) does not match PR #${prNumber} remote head (${parsed.headRefOid.slice(0, 7)}); push first or pass --allow-unpushed`,
      );
    }
  }
}

async function runReply(
  runtime: PrCommentsRuntime,
  options: Extract<PrCommentsCliOptions, { command: "reply" }>,
): Promise<number> {
  let body = options.body;
  if (options.bodyFile) {
    const fileContent = runtime.readTextFile(options.bodyFile);
    if (fileContent === null) {
      runtime.writeStderr(`unreadable body file: ${options.bodyFile}`);
      return 1;
    }
    body = fileContent;
  }

  if (!body) {
    runtime.writeStderr(formatPrCommentsUsage());
    return 2;
  }

  if (!options.allowUnpushed) {
    await verifyRemoteHeadMatches(runtime, options.prNumber);
  }

  if (options.dryRun) {
    runtime.writeStdout(
      `[dry-run] POST repos/{owner}/{repo}/pulls/${options.prNumber}/comments/${options.commentId}/replies`,
    );
    runtime.writeStdout(`[dry-run] body: ${body}`);
    return 0;
  }

  await execOrThrow(
    runtime,
    "gh",
    [
      "api",
      `repos/{owner}/{repo}/pulls/${options.prNumber}/comments/${options.commentId}/replies`,
      "-f",
      `body=${body}`,
    ],
    `reply to comment ${options.commentId} on PR #${options.prNumber}`,
  );
  runtime.writeStdout(
    `Replied to comment ${options.commentId} on PR #${options.prNumber} (thread left open)`,
  );
  return 0;
}

/**
 * Runs the `pr-comments` CLI workflow.
 *
 * @param argv - CLI arguments excluding executable and script path.
 * @param runtime - Injectable workflow IO runtime.
 * @returns Exit code (`0` success, `1` runtime failure, `2` usage error).
 */
export async function runPrCommentsCli(
  argv: readonly string[],
  runtime: PrCommentsRuntime,
): Promise<number> {
  return runWorkflowCli(
    argv,
    runtime,
    parsePrCommentsArgs,
    formatPrCommentsUsage,
    async (options) => {
      if (options.command === "list") {
        return runList(runtime, options.prNumber);
      }
      return runReply(runtime, options);
    },
    { catchExecutionErrors: true },
  );
}

function readOptionalTextFile(filePath: string): string | null {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * Builds the default Bun/Node production runtime for `pr-comments.ts`.
 *
 * @param env - Optional environment map override for testing.
 * @returns Production {@link PrCommentsRuntime}.
 */
export function createDefaultRuntime(
  env: Record<string, string | undefined> = process.env,
): PrCommentsRuntime {
  return {
    ...createBaseWorkflowRuntime(env),
    readTextFile: readOptionalTextFile,
  };
}

void runWorkflowCliMain(
  import.meta.main,
  runPrCommentsCli,
  createDefaultRuntime,
);
