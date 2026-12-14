import {
  execOrThrow,
  isRecord,
  parseCheckRunRecords,
  parsePullRequestGraphqlPages,
  parseReviewThreadPages,
  WorkflowCommandTimeoutError,
  type WorkflowIoRuntime,
} from "../workflow-runtime/workflow-runtime";

export type PrWaitRuntime = WorkflowIoRuntime & {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type PrWaitOptions = {
  prNumber?: number;
  timeoutSec: number;
  intervalSec: number;
  settleSec: number;
  commentWaitSec?: number;
};

export type CheckRunEntry = {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string;
  completedAt: string;
  htmlUrl: string;
  checkSuiteId?: number;
  appSlug?: string;
};

export type CommitStatusEntry = {
  context: string;
  state: string;
  targetUrl: string;
};

export type PrMetadataSnapshot = {
  number: number;
  headRefOid: string;
  reviewDecision: string;
  mergeStateStatus: string;
  mergeable: string;
};

export type NeedsReplyThread = {
  dbId: number | null;
  location: string;
  isOutdated: boolean;
  author: string;
  body: string;
};

export type AwaitingReviewerThread = {
  dbId: number | null;
  location: string;
  isOutdated: boolean;
  acknowledged: boolean;
};

export type ReviewThreadCounts = {
  unresolvedThreads: number;
  needsReplyThreads: number;
  awaitingReviewerThreads: number;
  acknowledgedAwaitingThreads: number;
  unconfirmedAwaitingThreads: number;
  needsReplyDetails: NeedsReplyThread[];
  unconfirmedAwaitingDetails: AwaitingReviewerThread[];
};

export type FailedCheckEntry = {
  id: number;
  name: string;
  conclusion: string;
  url: string;
  detail?: {
    title: string;
    summary: string;
    annotations: Array<{
      path: string;
      line: number;
      level: string;
      message: string;
    }>;
  };
};

export type WaitEvaluation = {
  stillRunning: boolean;
  pendingReasons: string[];
  pendingChecks: string[];
  nonRequiredPendingChecks: string[];
  failedChecks: FailedCheckEntry[];
  failedStatuses: Array<{ context: string; state: string; url: string }>;
  passedCount: number;
  skippedCount: number;
  totalCheckCount: number;
};

type PrWaitReport = {
  prNumber: number;
  metadata: PrMetadataSnapshot;
  threadCounts: ReviewThreadCounts;
  evaluation: WaitEvaluation;
  failedChecks: FailedCheckEntry[];
  warnings: string[];
  status: "green" | "failed" | "timed-out";
  exitCode: number;
  elapsedSec: number;
};

const PR_VIEW_FIELDS =
  "number,headRefOid,reviewDecision,mergeStateStatus,mergeable";
const POST_CHECK_WAIT_MS = 10_000;
const DEFAULT_COMMENT_WAIT_SEC = 120;
const MAX_ANNOTATIONS_PER_CHECK = 5;
const GITHUB_ACTIONS_APP_SLUG = "github-actions";
const POSITIVE_REACTION_CONTENTS = new Set([
  "THUMBS_UP",
  "ROCKET",
  "HOORAY",
  "HEART",
]);

const REVIEW_THREADS_QUERY =
  "query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) { repository(owner: $owner, name: $repo) { pullRequest(number: $pr) { author { login } commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename ... on CheckRun { name isRequired(pullRequestNumber: $pr) } ... on StatusContext { context isRequired(pullRequestNumber: $pr) } } } } } } } reviewThreads(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor } nodes { isResolved isOutdated path line originalLine comments(last: 1) { nodes { databaseId author { login } body reactions(first: 20) { nodes { content user { login } } } } } } } } } }";

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function parseTimestampMs(raw: string): number | undefined {
  if (!raw) return undefined;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : undefined;
}

function extractPositiveId(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function extractNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Parses paginated GitHub check-runs JSONL output into normalized entries.
 *
 * @param rawOut - Raw `gh api --paginate` stdout for commit check-runs.
 * @returns Parsed check-run entries.
 */
export function parseCheckRuns(rawOut: string): CheckRunEntry[] {
  return parseCheckRunRecords(rawOut).map((run) => {
    const checkSuiteId = isRecord(run.check_suite)
      ? extractPositiveId(run.check_suite.id)
      : undefined;
    const appSlug = isRecord(run.app)
      ? extractNonEmptyString(run.app.slug)
      : undefined;
    const entry: CheckRunEntry = {
      id: asNumber(run.id),
      name: asString(run.name),
      status: asString(run.status),
      conclusion: typeof run.conclusion === "string" ? run.conclusion : null,
      startedAt: asString(run.started_at),
      completedAt: asString(run.completed_at),
      htmlUrl: asString(run.html_url),
    };
    if (checkSuiteId !== undefined) entry.checkSuiteId = checkSuiteId;
    if (appSlug !== undefined) entry.appSlug = appSlug;
    return entry;
  });
}

function isNewerCheckRun(
  candidate: CheckRunEntry,
  current: CheckRunEntry,
  candidateOrder: number,
  currentOrder: number,
): boolean {
  if (candidate.id !== current.id && candidate.id > 0 && current.id > 0) {
    return candidate.id > current.id;
  }
  const candidateTime =
    parseTimestampMs(candidate.startedAt) ??
    parseTimestampMs(candidate.completedAt);
  const currentTime =
    parseTimestampMs(current.startedAt) ??
    parseTimestampMs(current.completedAt);
  if (
    candidateTime !== undefined &&
    currentTime !== undefined &&
    candidateTime !== currentTime
  ) {
    return candidateTime > currentTime;
  }
  return candidateOrder > currentOrder;
}

function checkRunDedupKey(entry: CheckRunEntry, index: number): string {
  if (!entry.name) return `__unnamed_${index}`;
  if (entry.checkSuiteId !== undefined) {
    return `${entry.checkSuiteId}\0${entry.name}`;
  }
  if (entry.appSlug !== undefined) {
    return `${entry.appSlug}\0${entry.name}`;
  }
  return entry.name;
}

/**
 * Deduplicates check runs by suite + name (falling back to app slug + name, then name),
 * retaining the newest run for each key.
 *
 * @param runs - Raw check-run entries for a commit.
 * @returns Deduplicated check-run entries.
 */
export function deduplicateCheckRuns(
  runs: readonly CheckRunEntry[],
): CheckRunEntry[] {
  const byKey = new Map<string, { entry: CheckRunEntry; order: number }>();
  for (let i = 0; i < runs.length; i++) {
    const entry = runs[i];
    if (!entry) continue;
    const key = checkRunDedupKey(entry, i);
    const existing = byKey.get(key);
    if (
      !existing ||
      isNewerCheckRun(entry, existing.entry, i, existing.order)
    ) {
      byKey.set(key, { entry, order: i });
    }
  }
  return Array.from(byKey.values(), (item) => item.entry);
}

/**
 * Parses GitHub combined commit status JSON into individual status entries.
 *
 * @param rawOut - Raw `gh api repos/{owner}/{repo}/commits/<sha>/status` stdout.
 * @returns Normalized commit status entries.
 */
export function parseCommitStatuses(rawOut: string): CommitStatusEntry[] {
  if (!rawOut.trim()) return [];
  const parsed: unknown = JSON.parse(rawOut);
  if (!isRecord(parsed) || !Array.isArray(parsed.statuses)) return [];
  const entries: CommitStatusEntry[] = [];
  for (const item of parsed.statuses) {
    if (!isRecord(item)) continue;
    entries.push({
      context: asString(item.context),
      state: asString(item.state),
      targetUrl: asString(item.target_url),
    });
  }
  return entries;
}

/**
 * Parses `gh pr view --json` output into a normalized metadata snapshot.
 *
 * @param rawOut - Raw `gh pr view` JSON stdout.
 * @returns Normalized PR metadata snapshot.
 */
export function parsePrMetadata(rawOut: string): PrMetadataSnapshot {
  const parsed: unknown = JSON.parse(rawOut);
  if (!isRecord(parsed)) {
    throw new Error("Invalid PR metadata response from gh pr view.");
  }

  return {
    number: asNumber(parsed.number),
    headRefOid: asString(parsed.headRefOid),
    reviewDecision: asString(parsed.reviewDecision),
    mergeStateStatus: asString(parsed.mergeStateStatus),
    mergeable: asString(parsed.mergeable),
  };
}

function formatThreadLocation(node: Record<string, unknown>): string {
  const path = asString(node.path);
  const line =
    extractPositiveId(node.line) ?? extractPositiveId(node.originalLine);
  if (!path) return "file";
  return `${path}:${line ?? "file"}`;
}

/**
 * Extracts required check names (`CheckRun.name` or `StatusContext.context`) from GraphQL `statusCheckRollup`.
 *
 * @param rawOut - Raw paginated GraphQL stdout containing `pullRequest.commits`.
 * @returns Set of check names marked `isRequired: true` for the target PR.
 */
export function parseRequiredCheckNames(rawOut: string): Set<string> {
  const required = new Set<string>();
  for (const pr of parsePullRequestGraphqlPages(rawOut)) {
    const commits = pr.commits;
    if (!isRecord(commits) || !Array.isArray(commits.nodes)) continue;
    const lastCommitNode = commits.nodes[commits.nodes.length - 1];
    if (!isRecord(lastCommitNode) || !isRecord(lastCommitNode.commit)) continue;
    const rollup = lastCommitNode.commit.statusCheckRollup;
    if (!isRecord(rollup) || !isRecord(rollup.contexts)) continue;
    if (!Array.isArray(rollup.contexts.nodes)) continue;
    for (const ctx of rollup.contexts.nodes) {
      if (!isRecord(ctx) || ctx.isRequired !== true) continue;
      const checkName =
        extractNonEmptyString(ctx.name) ?? extractNonEmptyString(ctx.context);
      if (checkName) required.add(checkName);
    }
  }
  return required;
}

function hasPositiveReviewerReaction(
  lastComment: Record<string, unknown> | undefined,
  prAuthor: string,
): boolean {
  if (!lastComment || !isRecord(lastComment.reactions)) return false;
  const nodes = lastComment.reactions.nodes;
  if (!Array.isArray(nodes)) return false;
  for (const reaction of nodes) {
    if (!isRecord(reaction)) continue;
    const content = asString(reaction.content);
    if (!POSITIVE_REACTION_CONTENTS.has(content)) continue;
    const reactor = isRecord(reaction.user)
      ? asString(reaction.user.login).toLowerCase()
      : "";
    if (reactor && reactor !== prAuthor) return true;
  }
  return false;
}

/**
 * Classifies open review threads and collects details for `needs-reply` and unconfirmed `awaiting-reviewer` threads.
 *
 * @param rawOut - Raw paginated GraphQL stdout containing `pullRequest.author` and `reviewThreads`.
 * @returns Thread counts plus details for unresolved threads awaiting author reply or reviewer confirmation.
 */
export function classifyReviewThreads(rawOut: string): ReviewThreadCounts {
  let awaitingReviewerThreads = 0;
  let acknowledgedAwaitingThreads = 0;
  const needsReplyDetails: NeedsReplyThread[] = [];
  const unconfirmedAwaitingDetails: AwaitingReviewerThread[] = [];

  for (const page of parseReviewThreadPages(rawOut)) {
    for (const node of page.nodes) {
      if (node.isResolved !== false) continue;
      const commentNodes =
        isRecord(node.comments) && Array.isArray(node.comments.nodes)
          ? node.comments.nodes
          : [];
      const lastComment = isRecord(commentNodes[commentNodes.length - 1])
        ? commentNodes[commentNodes.length - 1]
        : undefined;
      const rawAuthor =
        lastComment && isRecord(lastComment.author)
          ? asString(lastComment.author.login)
          : "";
      const lastAuthor = rawAuthor.toLowerCase();
      const dbId = lastComment
        ? (extractPositiveId(lastComment.databaseId) ?? null)
        : null;
      const location = formatThreadLocation(node);
      const isOutdated = node.isOutdated === true;

      if (page.prAuthor && lastAuthor === page.prAuthor) {
        awaitingReviewerThreads++;
        const acknowledged = hasPositiveReviewerReaction(
          lastComment,
          page.prAuthor,
        );
        if (acknowledged) {
          acknowledgedAwaitingThreads++;
        } else {
          unconfirmedAwaitingDetails.push({
            dbId,
            location,
            isOutdated,
            acknowledged: false,
          });
        }
        continue;
      }

      needsReplyDetails.push({
        dbId,
        location,
        isOutdated,
        author: rawAuthor || "unknown",
        body: lastComment ? asString(lastComment.body).trim() : "",
      });
    }
  }

  return {
    unresolvedThreads: needsReplyDetails.length + awaitingReviewerThreads,
    needsReplyThreads: needsReplyDetails.length,
    awaitingReviewerThreads,
    acknowledgedAwaitingThreads,
    unconfirmedAwaitingThreads: unconfirmedAwaitingDetails.length,
    needsReplyDetails,
    unconfirmedAwaitingDetails,
  };
}

function isCoreCheckRun(
  run: CheckRunEntry,
  requiredCheckNames?: ReadonlySet<string>,
): boolean {
  if (requiredCheckNames?.has(run.name)) return true;
  if (run.appSlug === undefined) return true;
  return run.appSlug === GITHUB_ACTIONS_APP_SLUG;
}

/**
 * Evaluates triggered check runs and commit statuses for one poll.
 *
 * @param input - Current poll check runs, commit statuses, and optional required check names.
 * @returns Structured evaluation indicating whether core checks are still running.
 */
export function evaluateWaitState(input: {
  checkRuns: readonly CheckRunEntry[];
  commitStatuses: readonly CommitStatusEntry[];
  requiredCheckNames?: ReadonlySet<string>;
}): WaitEvaluation {
  const deduped = deduplicateCheckRuns(input.checkRuns);
  const pendingChecks: string[] = [];
  const nonRequiredPendingChecks: string[] = [];
  const pendingReasons: string[] = [];
  const failedChecks: FailedCheckEntry[] = [];
  const failedStatuses: WaitEvaluation["failedStatuses"] = [];
  let passedCount = 0;
  let skippedCount = 0;

  for (const run of deduped) {
    if (run.status !== "completed") {
      if (isCoreCheckRun(run, input.requiredCheckNames)) {
        pendingChecks.push(run.name);
      } else {
        nonRequiredPendingChecks.push(run.name);
      }
      continue;
    }

    if (run.conclusion === "success") {
      passedCount++;
    } else if (run.conclusion === "neutral" || run.conclusion === "skipped") {
      skippedCount++;
    } else {
      failedChecks.push({
        id: run.id,
        name: run.name,
        conclusion: run.conclusion ?? "unknown",
        url: run.htmlUrl,
      });
    }
  }

  for (const status of input.commitStatuses) {
    if (status.state === "pending") {
      pendingChecks.push(status.context || "commit-status");
    } else if (status.state === "failure" || status.state === "error") {
      failedStatuses.push({
        context: status.context || "commit-status",
        state: status.state,
        url: status.targetUrl,
      });
    }
  }

  if (pendingChecks.length > 0) {
    pendingReasons.push(
      `${pendingChecks.length} check(s) still running: ${pendingChecks.join(", ")}`,
    );
  }

  return {
    stillRunning: pendingReasons.length > 0,
    pendingReasons,
    pendingChecks,
    nonRequiredPendingChecks,
    failedChecks,
    failedStatuses,
    passedCount,
    skippedCount,
    totalCheckCount: deduped.length,
  };
}

function parseCheckOutput(rawOut: string): { title: string; summary: string } {
  const parsed: unknown = JSON.parse(rawOut);
  if (!isRecord(parsed) || !isRecord(parsed.output)) {
    return { title: "", summary: "" };
  }
  return {
    title: asString(parsed.output.title).trim(),
    summary: asString(parsed.output.summary).trim(),
  };
}

function parseAnnotations(
  rawOut: string,
): NonNullable<FailedCheckEntry["detail"]>["annotations"] {
  const parsed: unknown = JSON.parse(rawOut);
  if (!Array.isArray(parsed)) return [];
  const annotations: NonNullable<FailedCheckEntry["detail"]>["annotations"] =
    [];
  for (const item of parsed) {
    if (!isRecord(item)) continue;
    annotations.push({
      path: asString(item.path),
      line: asNumber(item.start_line),
      level: asString(item.annotation_level) || "notice",
      message: asString(item.message).trim(),
    });
    if (annotations.length >= MAX_ANNOTATIONS_PER_CHECK) break;
  }
  return annotations;
}

async function fetchFailedCheckDetail(
  runtime: PrWaitRuntime,
  checkId: number,
  timeoutMs: number,
): Promise<FailedCheckEntry["detail"]> {
  if (checkId <= 0 || timeoutMs <= 0) return undefined;
  try {
    const [runRaw, annotationsRaw] = await Promise.all([
      execOrThrow(
        runtime,
        "gh",
        ["api", `repos/{owner}/{repo}/check-runs/${checkId}`],
        `Fetch check run ${checkId}`,
        { timeoutMs },
      ),
      execOrThrow(
        runtime,
        "gh",
        [
          "api",
          `repos/{owner}/{repo}/check-runs/${checkId}/annotations?per_page=10`,
        ],
        `Fetch annotations for check run ${checkId}`,
        { timeoutMs },
      ),
    ]);
    const output = parseCheckOutput(runRaw);
    const annotations = parseAnnotations(annotationsRaw);
    if (!output.title && !output.summary && annotations.length === 0) {
      return undefined;
    }
    return { title: output.title, summary: output.summary, annotations };
  } catch {
    return undefined;
  }
}

async function enrichFailedChecks(
  runtime: PrWaitRuntime,
  failedChecks: readonly FailedCheckEntry[],
  deadlineMs: number,
  now: () => number,
): Promise<FailedCheckEntry[]> {
  if (failedChecks.length === 0) return [];
  const remainingMs = deadlineMs - now();
  if (remainingMs <= 0) return [...failedChecks];
  return Promise.all(
    failedChecks.map(async (check) => {
      const detail = await fetchFailedCheckDetail(
        runtime,
        check.id,
        remainingMs,
      );
      return detail ? { ...check, detail } : check;
    }),
  );
}

async function resolveTargetPrNumber(
  runtime: PrWaitRuntime,
  explicitPr?: number,
): Promise<number> {
  if (explicitPr !== undefined) return explicitPr;
  const branch = (
    await execOrThrow(
      runtime,
      "git",
      ["branch", "--show-current"],
      "Read current branch",
    )
  ).trim();
  if (!branch) {
    throw new Error(
      "Cannot auto-detect PR number on detached HEAD; pass <pr-number> explicitly.",
    );
  }
  const prOut = (
    await execOrThrow(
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
      `Find open PR for branch ${branch}`,
    )
  ).trim();
  if (!prOut || !/^\d+$/.test(prOut)) {
    throw new Error(`No open pull request found for branch "${branch}".`);
  }
  return Number(prOut);
}

function buildWarnings(input: {
  evaluation: WaitEvaluation;
  threadCounts: ReviewThreadCounts;
  commentWaitTimedOut: boolean;
  commentWaitSec: number;
}): string[] {
  const warnings: string[] = [];
  if (input.evaluation.nonRequiredPendingChecks.length > 0) {
    warnings.push(
      `Non-required check(s) still running: ${input.evaluation.nonRequiredPendingChecks.join(", ")}`,
    );
  }
  if (
    input.commentWaitTimedOut &&
    input.threadCounts.unconfirmedAwaitingDetails.length > 0
  ) {
    const locations = input.threadCounts.unconfirmedAwaitingDetails.map(
      (thread) => `${thread.isOutdated ? "[outdated] " : ""}${thread.location}`,
    );
    warnings.push(
      `${input.threadCounts.unconfirmedAwaitingDetails.length} awaiting-reviewer thread(s) still unconfirmed after ${input.commentWaitSec}s comment wait: ${locations.join(", ")}`,
    );
  }
  return warnings;
}

function buildFinalReport(input: {
  prNumber: number;
  metadata: PrMetadataSnapshot;
  elapsedSec: number;
  threadCounts: ReviewThreadCounts;
  evaluation: WaitEvaluation;
  failedChecks?: FailedCheckEntry[];
  timedOut: boolean;
  commentWaitTimedOut?: boolean;
  commentWaitSec?: number;
}): PrWaitReport {
  const { evaluation, timedOut, threadCounts, metadata } = input;
  const failedChecks = input.failedChecks ?? evaluation.failedChecks;
  const hasFailures =
    failedChecks.length > 0 || evaluation.failedStatuses.length > 0;

  let status: PrWaitReport["status"];
  let exitCode: number;
  if (timedOut) {
    status = "timed-out";
    exitCode = 3;
  } else if (hasFailures) {
    status = "failed";
    exitCode = 1;
  } else {
    status = "green";
    exitCode = 0;
  }

  const warnings =
    status === "green"
      ? buildWarnings({
          evaluation,
          threadCounts,
          commentWaitTimedOut: input.commentWaitTimedOut === true,
          commentWaitSec: input.commentWaitSec ?? DEFAULT_COMMENT_WAIT_SEC,
        })
      : [];

  return {
    prNumber: input.prNumber,
    metadata,
    threadCounts,
    evaluation,
    failedChecks,
    warnings,
    status,
    exitCode,
    elapsedSec: input.elapsedSec,
  };
}

function appendFailedCheckLines(
  lines: string[],
  failedChecks: readonly FailedCheckEntry[],
): void {
  if (failedChecks.length === 0) return;
  lines.push("Failed checks:");
  for (const check of failedChecks) {
    lines.push(
      `  - ${check.name} (${check.conclusion})${check.url ? `: ${check.url}` : ""}`,
    );
    if (!check.detail) continue;
    if (check.detail.title) lines.push(`    Title: ${check.detail.title}`);
    if (check.detail.summary) {
      lines.push(`    Summary: ${check.detail.summary}`);
    }
    for (const ann of check.detail.annotations) {
      lines.push(`    - ${ann.path}:${ann.line} [${ann.level}] ${ann.message}`);
    }
  }
}

function appendNeedsReplyLines(
  lines: string[],
  threads: readonly NeedsReplyThread[],
): void {
  if (threads.length === 0) return;
  lines.push("Needs-reply threads:");
  for (const thread of threads) {
    const dbTag = thread.dbId !== null ? `[dbId=${thread.dbId}] ` : "";
    const outdatedTag = thread.isOutdated ? "[outdated] " : "";
    lines.push(
      `  - ${dbTag}${outdatedTag}${thread.location} @${thread.author}:`,
    );
    if (thread.body) {
      for (const bodyLine of thread.body.split("\n")) {
        lines.push(`    ${bodyLine}`);
      }
    }
  }
}

function formatHumanReport(report: PrWaitReport): string {
  const { metadata, evaluation, threadCounts, failedChecks } = report;
  const review = metadata.reviewDecision || "NONE";
  const mergeState = metadata.mergeStateStatus || "UNKNOWN";
  const mergeable = metadata.mergeable || "UNKNOWN";
  const totalPending =
    evaluation.pendingChecks.length +
    evaluation.nonRequiredPendingChecks.length;
  const lines = [
    `PR #${report.prNumber} (${metadata.headRefOid.slice(0, 7)}) wait result: ${report.status} (exit ${report.exitCode}, ${report.elapsedSec}s)`,
    `Review: ${review} | Merge state: ${mergeState} | Mergeable: ${mergeable}`,
    `Checks: ${evaluation.passedCount} passed, ${failedChecks.length + evaluation.failedStatuses.length} failed, ${evaluation.skippedCount} skipped/neutral, ${totalPending} pending (total ${evaluation.totalCheckCount})`,
    `Unresolved review threads: ${threadCounts.unresolvedThreads} (${threadCounts.needsReplyThreads} needs-reply, ${threadCounts.awaitingReviewerThreads} awaiting-reviewer)`,
  ];
  appendFailedCheckLines(lines, failedChecks);
  if (evaluation.failedStatuses.length > 0) {
    lines.push("Failed commit statuses:");
    for (const st of evaluation.failedStatuses) {
      lines.push(
        `  - ${st.context} (${st.state})${st.url ? `: ${st.url}` : ""}`,
      );
    }
  }
  if (evaluation.pendingReasons.length > 0) {
    lines.push("Still pending:");
    for (const reason of evaluation.pendingReasons) {
      lines.push(`  - ${reason}`);
    }
  }
  if (report.warnings.length > 0) {
    lines.push("Warnings:");
    for (const warning of report.warnings) {
      lines.push(`  - ${warning}`);
    }
  }
  appendNeedsReplyLines(lines, threadCounts.needsReplyDetails);
  return lines.join("\n");
}

type PollOutcome =
  | { kind: "timed-out" }
  | { kind: "failed" }
  | { kind: "done"; commentWaitTimedOut: boolean }
  | {
      kind: "sleep";
      waitMs: number;
      nextStablePolls: number;
      nextCommentWindowStartMs: number | undefined;
    };

function evaluatePollOutcome(input: {
  evaluation: WaitEvaluation;
  threadCounts: ReviewThreadCounts;
  stablePolls: number;
  commentWindowStartMs: number | undefined;
  commentWaitMs: number;
  nowMs: number;
  deadlineMs: number;
  intervalMs: number;
}): PollOutcome {
  const {
    evaluation,
    threadCounts,
    stablePolls,
    commentWindowStartMs,
    commentWaitMs,
    nowMs,
    deadlineMs,
    intervalMs,
  } = input;
  const remainingMs = deadlineMs - nowMs;

  if (evaluation.stillRunning) {
    if (remainingMs <= 0) return { kind: "timed-out" };
    return {
      kind: "sleep",
      waitMs: Math.min(intervalMs, remainingMs),
      nextStablePolls: 0,
      nextCommentWindowStartMs: undefined,
    };
  }

  const hasFailures =
    evaluation.failedChecks.length > 0 || evaluation.failedStatuses.length > 0;
  if (hasFailures) return { kind: "failed" };

  const nextStablePolls = stablePolls + 1;
  if (nextStablePolls < 2) {
    if (remainingMs <= 0) {
      return {
        kind: "done",
        commentWaitTimedOut:
          evaluation.nonRequiredPendingChecks.length > 0 ||
          threadCounts.unconfirmedAwaitingThreads > 0,
      };
    }
    return {
      kind: "sleep",
      waitMs: Math.min(POST_CHECK_WAIT_MS, remainingMs),
      nextStablePolls,
      nextCommentWindowStartMs: undefined,
    };
  }

  if (threadCounts.needsReplyThreads > 0) {
    return { kind: "done", commentWaitTimedOut: false };
  }

  const needsCommentWait =
    commentWaitMs > 0 &&
    (threadCounts.unconfirmedAwaitingThreads > 0 ||
      evaluation.nonRequiredPendingChecks.length > 0);
  if (!needsCommentWait) {
    return { kind: "done", commentWaitTimedOut: false };
  }

  const windowStart = commentWindowStartMs ?? nowMs;
  const commentRemainingMs = windowStart + commentWaitMs - nowMs;
  const sleepBudgetMs = Math.min(commentRemainingMs, remainingMs);
  if (sleepBudgetMs <= 0) {
    return { kind: "done", commentWaitTimedOut: true };
  }

  return {
    kind: "sleep",
    waitMs: Math.min(intervalMs, sleepBudgetMs),
    nextStablePolls,
    nextCommentWindowStartMs: windowStart,
  };
}

/**
 * Waits for core CI check runs and commit statuses on a PR to settle,
 * exiting immediately on failure or running a 10-second confirmation poll when green,
 * then waits up to `commentWaitSec` for unconfirmed `awaiting-reviewer` threads or non-required checks to settle,
 * and prints compact plain-text status, metadata, warnings, failure annotations, and `needs-reply` thread details.
 *
 * @param runtime - Pull-request CLI runtime.
 * @param options - Wait command options.
 * @returns Exit code (`0` green, `1` failed, `3` timed-out).
 */
export async function runPrWait(
  runtime: PrWaitRuntime,
  options: PrWaitOptions,
): Promise<number> {
  const now = runtime.now ?? (() => Date.now());
  const sleep = runtime.sleep ?? ((ms: number) => Bun.sleep(ms));

  const prNumber = await resolveTargetPrNumber(runtime, options.prNumber);
  const startMs = now();
  const deadlineMs = startMs + options.timeoutSec * 1000;
  const commentWaitSec = options.commentWaitSec ?? DEFAULT_COMMENT_WAIT_SEC;
  const commentWaitMs = Math.max(0, commentWaitSec * 1000);

  if (options.settleSec > 0 && now() < deadlineMs) {
    await sleep(Math.min(options.settleSec * 1000, deadlineMs - now()));
  }

  let lastMetadata: PrMetadataSnapshot = {
    number: prNumber,
    headRefOid: "",
    reviewDecision: "",
    mergeStateStatus: "",
    mergeable: "",
  };
  let lastEvaluation: WaitEvaluation = {
    stillRunning: true,
    pendingReasons: ["Timed out before completing a poll"],
    pendingChecks: [],
    nonRequiredPendingChecks: [],
    failedChecks: [],
    failedStatuses: [],
    passedCount: 0,
    skippedCount: 0,
    totalCheckCount: 0,
  };
  let lastThreadCounts: ReviewThreadCounts = {
    unresolvedThreads: 0,
    needsReplyThreads: 0,
    awaitingReviewerThreads: 0,
    acknowledgedAwaitingThreads: 0,
    unconfirmedAwaitingThreads: 0,
    needsReplyDetails: [],
    unconfirmedAwaitingDetails: [],
  };
  let stablePolls = 0;
  let commentWindowStartMs: number | undefined;
  let finalReport: PrWaitReport | undefined;

  const makeTimeoutReport = (): PrWaitReport => {
    const coreChecksGreen =
      stablePolls >= 1 &&
      !lastEvaluation.stillRunning &&
      lastEvaluation.failedChecks.length === 0 &&
      lastEvaluation.failedStatuses.length === 0;
    return buildFinalReport({
      prNumber,
      metadata: lastMetadata,
      elapsedSec: Math.max(0, Math.round((now() - startMs) / 1000)),
      threadCounts: lastThreadCounts,
      evaluation: lastEvaluation,
      timedOut: !coreChecksGreen,
      commentWaitTimedOut: coreChecksGreen,
      commentWaitSec,
    });
  };

  while (!finalReport) {
    const pollRemainingMs = deadlineMs - now();
    if (pollRemainingMs <= 0) {
      finalReport = makeTimeoutReport();
      break;
    }

    let metadata: PrMetadataSnapshot;
    let checksRaw: string;
    let statusRaw: string;
    let threadsRaw: string;
    try {
      // oxlint-disable-next-line no-await-in-loop -- sequential CI poll loop
      const metaRaw = await execOrThrow(
        runtime,
        "gh",
        ["pr", "view", String(prNumber), "--json", PR_VIEW_FIELDS],
        `Inspect PR #${prNumber}`,
        { timeoutMs: Math.max(1, deadlineMs - now()) },
      );
      metadata = parsePrMetadata(metaRaw);
      if (
        lastMetadata.headRefOid &&
        metadata.headRefOid !== lastMetadata.headRefOid
      ) {
        stablePolls = 0;
        commentWindowStartMs = undefined;
      }
      lastMetadata = metadata;

      const apiRemainingMs = deadlineMs - now();
      if (apiRemainingMs <= 0) {
        finalReport = makeTimeoutReport();
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- sequential CI poll loop
      [checksRaw, statusRaw, threadsRaw] = await Promise.all([
        execOrThrow(
          runtime,
          "gh",
          [
            "api",
            "--paginate",
            `repos/{owner}/{repo}/commits/${metadata.headRefOid}/check-runs?per_page=100`,
          ],
          `Query check-runs for PR #${prNumber}`,
          { timeoutMs: apiRemainingMs },
        ),
        execOrThrow(
          runtime,
          "gh",
          ["api", `repos/{owner}/{repo}/commits/${metadata.headRefOid}/status`],
          `Query commit status for PR #${prNumber}`,
          { timeoutMs: apiRemainingMs },
        ),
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
            `pr=${prNumber}`,
            "-f",
            `query=${REVIEW_THREADS_QUERY}`,
          ],
          `Query review threads for PR #${prNumber}`,
          { timeoutMs: apiRemainingMs },
        ),
      ]);
    } catch (error) {
      if (error instanceof WorkflowCommandTimeoutError) {
        finalReport = makeTimeoutReport();
        break;
      }
      throw error;
    }

    const evaluation = evaluateWaitState({
      checkRuns: parseCheckRuns(checksRaw),
      commitStatuses: parseCommitStatuses(statusRaw),
      requiredCheckNames: parseRequiredCheckNames(threadsRaw),
    });
    const threadCounts = classifyReviewThreads(threadsRaw);
    lastEvaluation = evaluation;
    lastThreadCounts = threadCounts;

    const outcome = evaluatePollOutcome({
      evaluation,
      threadCounts,
      stablePolls,
      commentWindowStartMs,
      commentWaitMs,
      nowMs: now(),
      deadlineMs,
      intervalMs: options.intervalSec * 1000,
    });

    if (outcome.kind === "timed-out") {
      finalReport = makeTimeoutReport();
      break;
    }
    if (outcome.kind === "failed") {
      // oxlint-disable-next-line no-await-in-loop -- sequential CI poll loop
      const enrichedChecks = await enrichFailedChecks(
        runtime,
        evaluation.failedChecks,
        deadlineMs,
        now,
      );
      finalReport = buildFinalReport({
        prNumber,
        metadata,
        elapsedSec: Math.max(0, Math.round((now() - startMs) / 1000)),
        threadCounts,
        evaluation,
        failedChecks: enrichedChecks,
        timedOut: false,
      });
      break;
    }
    if (outcome.kind === "done") {
      finalReport = buildFinalReport({
        prNumber,
        metadata,
        elapsedSec: Math.max(0, Math.round((now() - startMs) / 1000)),
        threadCounts,
        evaluation,
        timedOut: false,
        commentWaitTimedOut: outcome.commentWaitTimedOut,
        commentWaitSec,
      });
      break;
    }

    stablePolls = outcome.nextStablePolls;
    commentWindowStartMs = outcome.nextCommentWindowStartMs;
    // oxlint-disable-next-line no-await-in-loop -- sequential CI poll loop
    await sleep(outcome.waitMs);
  }

  runtime.writeStdout(formatHumanReport(finalReport));
  return finalReport.exitCode;
}
