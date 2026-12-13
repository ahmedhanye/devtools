import {
  execOrThrow,
  isRecord,
  parseCheckRunRecords,
  parseReviewThreadPages,
  WorkflowCommandTimeoutError,
  type WorkflowIoRuntime,
} from "./workflow-runtime";

export type PrWaitRuntime = WorkflowIoRuntime & {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type PrWaitOptions = {
  prNumber?: number;
  timeoutSec: number;
  intervalSec: number;
  settleSec: number;
  json: boolean;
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
};

export type ReviewThreadCounts = {
  unresolvedThreads: number;
  needsReplyThreads: number;
  awaitingReviewerThreads: number;
};

export type WaitEvaluation = {
  stillRunning: boolean;
  pendingReasons: string[];
  pendingChecks: string[];
  failedChecks: Array<{ name: string; conclusion: string; url: string }>;
  failedStatuses: Array<{ context: string; state: string; url: string }>;
  passedCount: number;
  skippedCount: number;
  totalCheckCount: number;
};

export type PrWaitReport = ReviewThreadCounts & {
  prNumber: number;
  headRefOid: string;
  status: "green" | "failed" | "timed-out";
  exitCode: number;
  elapsedSec: number;
  totalChecks: number;
  passedChecks: number;
  skippedChecks: number;
  pendingChecks: string[];
  pendingReasons: string[];
  failedChecks: Array<{ name: string; conclusion: string; url: string }>;
  failedStatuses: Array<{ context: string; state: string; url: string }>;
};

const PR_VIEW_FIELDS = "number,headRefOid";
const POST_CHECK_WAIT_MS = 30_000;

const REVIEW_THREADS_QUERY =
  "query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) { repository(owner: $owner, name: $repo) { pullRequest(number: $pr) { author { login } reviewThreads(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor } nodes { isResolved comments(last: 1) { nodes { author { login } } } } } } } }";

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
  };
}

/**
 * Counts open review threads classified by whether the PR author commented last.
 *
 * @param rawOut - Raw paginated GraphQL stdout containing `pullRequest.author` and `reviewThreads`.
 * @returns Total unresolved count plus `needs-reply` and `awaiting-reviewer` counts.
 */
export function classifyReviewThreads(rawOut: string): ReviewThreadCounts {
  let needsReplyThreads = 0;
  let awaitingReviewerThreads = 0;

  for (const page of parseReviewThreadPages(rawOut)) {
    for (const node of page.nodes) {
      if (node.isResolved !== false) continue;
      const commentNodes =
        isRecord(node.comments) && Array.isArray(node.comments.nodes)
          ? node.comments.nodes
          : [];
      const lastComment = commentNodes[commentNodes.length - 1];
      const lastAuthor =
        isRecord(lastComment) && isRecord(lastComment.author)
          ? asString(lastComment.author.login).toLowerCase()
          : "";

      if (page.prAuthor && lastAuthor === page.prAuthor) {
        awaitingReviewerThreads++;
      } else {
        needsReplyThreads++;
      }
    }
  }

  return {
    unresolvedThreads: needsReplyThreads + awaitingReviewerThreads,
    needsReplyThreads,
    awaitingReviewerThreads,
  };
}

/**
 * Evaluates triggered check runs and commit statuses for one poll.
 *
 * @param input - Current poll check runs and commit statuses.
 * @returns Structured evaluation indicating whether checks are still running.
 */
export function evaluateWaitState(input: {
  checkRuns: readonly CheckRunEntry[];
  commitStatuses: readonly CommitStatusEntry[];
}): WaitEvaluation {
  const deduped = deduplicateCheckRuns(input.checkRuns);
  const pendingChecks: string[] = [];
  const pendingReasons: string[] = [];
  const failedChecks: WaitEvaluation["failedChecks"] = [];
  const failedStatuses: WaitEvaluation["failedStatuses"] = [];
  let passedCount = 0;
  let skippedCount = 0;

  for (const run of deduped) {
    if (run.status !== "completed") {
      pendingChecks.push(run.name);
      continue;
    }

    if (run.conclusion === "success") {
      passedCount++;
    } else if (run.conclusion === "neutral" || run.conclusion === "skipped") {
      skippedCount++;
    } else {
      failedChecks.push({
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
    failedChecks,
    failedStatuses,
    passedCount,
    skippedCount,
    totalCheckCount: deduped.length,
  };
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

function buildFinalReport(input: {
  prNumber: number;
  headRefOid: string;
  elapsedSec: number;
  threadCounts: ReviewThreadCounts;
  evaluation: WaitEvaluation;
  timedOut: boolean;
}): PrWaitReport {
  const { evaluation, timedOut, threadCounts } = input;
  const hasFailures =
    evaluation.failedChecks.length > 0 || evaluation.failedStatuses.length > 0;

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

  return {
    prNumber: input.prNumber,
    headRefOid: input.headRefOid,
    status,
    exitCode,
    elapsedSec: input.elapsedSec,
    unresolvedThreads: threadCounts.unresolvedThreads,
    needsReplyThreads: threadCounts.needsReplyThreads,
    awaitingReviewerThreads: threadCounts.awaitingReviewerThreads,
    totalChecks: evaluation.totalCheckCount,
    passedChecks: evaluation.passedCount,
    skippedChecks: evaluation.skippedCount,
    pendingChecks: evaluation.pendingChecks,
    pendingReasons: evaluation.pendingReasons,
    failedChecks: evaluation.failedChecks,
    failedStatuses: evaluation.failedStatuses,
  };
}

function formatHumanReport(report: PrWaitReport): string {
  const lines = [
    `PR #${report.prNumber} (${report.headRefOid.slice(0, 7)}) wait result: ${report.status} (exit ${report.exitCode}, ${report.elapsedSec}s)`,
    `Checks: ${report.passedChecks} passed, ${report.failedChecks.length + report.failedStatuses.length} failed, ${report.skippedChecks} skipped/neutral, ${report.pendingChecks.length} pending (total ${report.totalChecks})`,
    `Unresolved review threads: ${report.unresolvedThreads} (${report.needsReplyThreads} needs-reply, ${report.awaitingReviewerThreads} awaiting-reviewer)`,
  ];
  if (report.failedChecks.length > 0) {
    lines.push("Failed checks:");
    for (const check of report.failedChecks) {
      lines.push(
        `  - ${check.name} (${check.conclusion})${check.url ? `: ${check.url}` : ""}`,
      );
    }
  }
  if (report.failedStatuses.length > 0) {
    lines.push("Failed commit statuses:");
    for (const st of report.failedStatuses) {
      lines.push(
        `  - ${st.context} (${st.state})${st.url ? `: ${st.url}` : ""}`,
      );
    }
  }
  if (report.pendingReasons.length > 0) {
    lines.push("Still pending:");
    for (const reason of report.pendingReasons) {
      lines.push(`  - ${reason}`);
    }
  }
  return lines.join("\n");
}

/**
 * Waits for triggered CI check runs and commit statuses on a PR to settle,
 * followed by a 30-second confirmation poll before reporting final status and thread counts.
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

  if (options.settleSec > 0 && now() < deadlineMs) {
    await sleep(Math.min(options.settleSec * 1000, deadlineMs - now()));
  }

  let lastHeadSha: string | undefined;
  let lastEvaluation: WaitEvaluation = {
    stillRunning: true,
    pendingReasons: ["Timed out before completing a poll"],
    pendingChecks: [],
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
  };
  let stablePolls = 0;
  let finalReport: PrWaitReport | undefined;

  const makeTimeoutReport = (): PrWaitReport =>
    buildFinalReport({
      prNumber,
      headRefOid: lastHeadSha ?? "",
      elapsedSec: Math.max(0, Math.round((now() - startMs) / 1000)),
      threadCounts: lastThreadCounts,
      evaluation: lastEvaluation,
      timedOut: true,
    });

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
      if (lastHeadSha !== undefined && metadata.headRefOid !== lastHeadSha) {
        stablePolls = 0;
      }
      lastHeadSha = metadata.headRefOid;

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
    });
    const threadCounts = classifyReviewThreads(threadsRaw);
    lastEvaluation = evaluation;
    lastThreadCounts = threadCounts;

    if (!evaluation.stillRunning) {
      stablePolls++;
      if (stablePolls >= 2) {
        finalReport = buildFinalReport({
          prNumber,
          headRefOid: metadata.headRefOid,
          elapsedSec: Math.max(0, Math.round((now() - startMs) / 1000)),
          threadCounts,
          evaluation,
          timedOut: false,
        });
        break;
      }
    } else {
      stablePolls = 0;
    }

    const remainingMs = deadlineMs - now();
    if (remainingMs <= 0) {
      finalReport = makeTimeoutReport();
      break;
    }

    const waitMs =
      stablePolls === 1 ? POST_CHECK_WAIT_MS : options.intervalSec * 1000;
    // oxlint-disable-next-line no-await-in-loop -- sequential CI poll loop
    await sleep(Math.min(waitMs, remainingMs));
  }

  runtime.writeStdout(
    options.json ? JSON.stringify(finalReport) : formatHumanReport(finalReport),
  );
  return finalReport.exitCode;
}
