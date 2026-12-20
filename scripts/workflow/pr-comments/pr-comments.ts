import { readFileSync } from "node:fs";
import {
  assertBodyOrBodyFile,
  createBaseWorkflowRuntime,
  execGhViewJson,
  execOrThrow,
  isPositiveIntString,
  isRecord,
  parseReviewThreadPages,
  parseSubcommandHead,
  readOptionalTextFile,
  runWorkflowCli,
  runWorkflowCliMain,
  type WorkflowIoRuntime,
} from "../workflow-runtime/workflow-runtime";

export interface PrCommentsRuntime extends WorkflowIoRuntime {
  readTextFile: (filePath: string) => string | null;
  readStdin: () => string;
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
    }
  | {
      command: "reply-batch";
      prNumber: number;
      batchFile: string;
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
    "  bun run pr:comments reply <pr-number> --batch <file.json|-> [--allow-unpushed] [--dry-run]",
  ].join("\n");
}

function extractReplyFlags(rest: readonly string[]): {
  batchFile: string;
  body: string;
  bodyFile: string;
  hasBatch: boolean;
  hasBody: boolean;
  hasBodyFile: boolean;
  allowUnpushed: boolean;
  dryRun: boolean;
} {
  let batchFile = "";
  let body = "";
  let bodyFile = "";
  let hasBatch = false;
  let hasBody = false;
  let hasBodyFile = false;
  let allowUnpushed = false;
  let dryRun = false;

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? "";
    if (arg === "--allow-unpushed") {
      allowUnpushed = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (
      (arg === "--batch" || arg === "--body" || arg === "--body-file") &&
      i + 1 < rest.length
    ) {
      const value = rest[++i] ?? "";
      if (arg === "--batch") {
        if (!value || (value !== "-" && value.startsWith("-"))) {
          throw new Error(formatPrCommentsUsage());
        }
        batchFile = value;
        hasBatch = true;
      }
      if (arg === "--body") {
        body = value;
        hasBody = true;
      }
      if (arg === "--body-file") {
        bodyFile = value;
        hasBodyFile = true;
      }
    } else {
      throw new Error(formatPrCommentsUsage());
    }
  }
  return {
    batchFile,
    body,
    bodyFile,
    hasBatch,
    hasBody,
    hasBodyFile,
    allowUnpushed,
    dryRun,
  };
}

function parseReplyArgs(argv: readonly string[]): PrCommentsCliOptions {
  const prRaw = argv[0] ?? "";
  if (!isPositiveIntString(prRaw)) {
    throw new Error(formatPrCommentsUsage());
  }
  const prNumber = Number(prRaw);
  const tail = argv.slice(1);
  const first = tail[0] ?? "";
  if (first.startsWith("-")) {
    const flags = extractReplyFlags(tail);
    if (!flags.hasBatch || flags.hasBody || flags.hasBodyFile) {
      throw new Error(formatPrCommentsUsage());
    }
    return {
      command: "reply-batch",
      prNumber,
      batchFile: flags.batchFile,
      allowUnpushed: flags.allowUnpushed,
      dryRun: flags.dryRun,
      help: false,
    };
  }
  if (!isPositiveIntString(first)) {
    throw new Error(formatPrCommentsUsage());
  }
  const flags = extractReplyFlags(tail.slice(1));
  if (flags.hasBatch) {
    throw new Error(formatPrCommentsUsage());
  }
  assertBodyOrBodyFile(
    flags.hasBody,
    flags.hasBodyFile,
    flags.body,
    formatPrCommentsUsage,
  );

  return {
    command: "reply",
    prNumber,
    commentId: Number(first),
    body: flags.body,
    bodyFile: flags.bodyFile,
    allowUnpushed: flags.allowUnpushed,
    dryRun: flags.dryRun,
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
): Promise<string> {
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
    return `passed (local HEAD ${localHead.slice(0, 7)} matches PR #${prNumber} remote head)`;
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
    return `passed (local branch ${parsed.headRefName} ${branchHead.slice(0, 7)} matches PR #${prNumber} remote head)`;
  }
  return `skipped (branch ${parsed.headRefName} not present locally)`;
}

async function runUnpushedHeadGuard(
  runtime: PrCommentsRuntime,
  options: { prNumber: number; allowUnpushed: boolean; dryRun: boolean },
): Promise<void> {
  if (options.allowUnpushed) {
    if (options.dryRun) {
      runtime.writeStdout(
        "[dry-run] unpushed-head guard: bypassed (--allow-unpushed)",
      );
    }
    return;
  }
  const status = await verifyRemoteHeadMatches(runtime, options.prNumber);
  if (options.dryRun) {
    runtime.writeStdout(`[dry-run] unpushed-head guard: ${status}`);
  }
}

async function postSingleReply(
  runtime: PrCommentsRuntime,
  prNumber: number,
  commentId: number,
  body: string,
  dryRun: boolean,
): Promise<void> {
  if (dryRun) {
    runtime.writeStdout(
      `[dry-run] POST repos/{owner}/{repo}/pulls/${prNumber}/comments/${commentId}/replies`,
    );
    runtime.writeStdout(`[dry-run] body: ${body}`);
    return;
  }

  await execOrThrow(
    runtime,
    "gh",
    [
      "api",
      `repos/{owner}/{repo}/pulls/${prNumber}/comments/${commentId}/replies`,
      "-f",
      `body=${body}`,
    ],
    `reply to comment ${commentId} on PR #${prNumber}`,
  );
  runtime.writeStdout(
    `Replied to comment ${commentId} on PR #${prNumber} (thread left open)`,
  );
}

function parseBatchReplies(
  rawJson: string,
): Array<{ commentId: number; body: string }> {
  const parsed: unknown = JSON.parse(rawJson);
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(
      "invalid batch: expected non-empty JSON array of { commentId, body }",
    );
  }
  return parsed.map((entry, idx) => {
    if (
      !isRecord(entry) ||
      typeof entry.commentId !== "number" ||
      !Number.isInteger(entry.commentId) ||
      entry.commentId < 1 ||
      typeof entry.body !== "string" ||
      !entry.body.trim()
    ) {
      throw new Error(
        `invalid batch entry at index ${idx}: expected positive integer commentId and non-empty body`,
      );
    }
    return { commentId: entry.commentId, body: entry.body };
  });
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

  if (!body.trim()) {
    runtime.writeStderr("invalid --body: must be non-empty");
    return 2;
  }

  await runUnpushedHeadGuard(runtime, options);

  await postSingleReply(
    runtime,
    options.prNumber,
    options.commentId,
    body,
    options.dryRun,
  );
  return 0;
}

async function runReplyBatch(
  runtime: PrCommentsRuntime,
  options: Extract<PrCommentsCliOptions, { command: "reply-batch" }>,
): Promise<number> {
  const raw =
    options.batchFile === "-"
      ? runtime.readStdin()
      : runtime.readTextFile(options.batchFile);
  if (raw === null) {
    runtime.writeStderr(`unreadable batch file: ${options.batchFile}`);
    return 1;
  }

  const entries = parseBatchReplies(raw);
  await runUnpushedHeadGuard(runtime, options);

  await Promise.all(
    entries.map((entry) =>
      postSingleReply(
        runtime,
        options.prNumber,
        entry.commentId,
        entry.body,
        options.dryRun,
      ),
    ),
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
      if (options.command === "reply-batch") {
        return runReplyBatch(runtime, options);
      }
      return runReply(runtime, options);
    },
    { catchExecutionErrors: true },
  );
}

/**
 * Builds the default Bun/Node production runtime for `pr-comments.ts`.
 *
 * @param env - Optional environment map override for testing.
 * @param seam - Optional stdin descriptor override for testing.
 * @returns Production {@link PrCommentsRuntime}.
 */
export function createDefaultRuntime(
  env: Record<string, string | undefined> = process.env,
  seam?: { stdinFd?: number },
): PrCommentsRuntime {
  return {
    ...createBaseWorkflowRuntime(env),
    readTextFile: readOptionalTextFile,
    readStdin: () => readFileSync(seam?.stdinFd ?? 0, "utf8"),
  };
}

void runWorkflowCliMain(
  import.meta.main,
  runPrCommentsCli,
  createDefaultRuntime,
);
