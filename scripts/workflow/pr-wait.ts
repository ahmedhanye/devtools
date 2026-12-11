import {
  countUnresolvedThreads,
  execOrThrow,
  isRecord,
  parseCheckRunRecords,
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
  greptileGraceSec: number;
  json: boolean;
};

export type CheckRunEntry = {
  id: number;
  name: string;
  appSlug: string;
  status: string;
  conclusion: string | null;
  startedAt: string;
  completedAt: string;
  htmlUrl: string;
  outputTitle: string;
  outputSummary: string;
};

export type CommitStatusEntry = {
  context: string;
  state: string;
  targetUrl: string;
};

export type PrMetadataSnapshot = {
  number: number;
  headRefOid: string;
  createdAt: string;
  latestCommitAt?: string;
  comments: Array<{ author: string; text: string; timestamp: string }>;
  reviews: Array<{ author: string; text: string; timestamp: string }>;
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
  reviewerWarning?: {
    reviewer: string;
    kind: "rate-limited" | "paused";
    detail: string;
  };
};

export type PrWaitReport = {
  prNumber: number;
  headRefOid: string;
  status: "green" | "failed" | "reviewer-skipped" | "timed-out";
  exitCode: number;
  elapsedSec: number;
  unresolvedThreads: number;
  totalChecks: number;
  passedChecks: number;
  skippedChecks: number;
  pendingChecks: string[];
  pendingReasons: string[];
  failedChecks: Array<{ name: string; conclusion: string; url: string }>;
  failedStatuses: Array<{ context: string; state: string; url: string }>;
  reviewerWarning?: {
    reviewer: string;
    kind: "rate-limited" | "paused";
    detail: string;
  };
};

const PR_VIEW_FIELDS = "number,headRefOid,createdAt,comments,reviews";
const PR_VIEW_INIT_FIELDS =
  "number,headRefOid,createdAt,commits,comments,reviews";

const REVIEW_THREADS_QUERY =
  "query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) { repository(owner: $owner, name: $repo) { pullRequest(number: $pr) { reviewThreads(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor } nodes { isResolved } } } } }";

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

function parseActorEvents(
  rawList: unknown,
  textField: "body" | "state",
  timeField: "createdAt" | "submittedAt",
): Array<{ author: string; text: string; timestamp: string }> {
  if (!Array.isArray(rawList)) return [];
  const events: Array<{ author: string; text: string; timestamp: string }> = [];
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    events.push({
      author: isRecord(item.author) ? asString(item.author.login) : "",
      text: asString(item[textField]),
      timestamp: asString(item[timeField]),
    });
  }
  return events;
}

/**
 * Parses paginated GitHub check-runs JSONL output into normalized entries.
 *
 * @param rawOut - Raw `gh api --paginate` stdout for commit check-runs.
 * @returns Parsed check-run entries.
 */
export function parseCheckRuns(rawOut: string): CheckRunEntry[] {
  return parseCheckRunRecords(rawOut).map((run) => {
    const output = isRecord(run.output) ? run.output : undefined;
    return {
      id: asNumber(run.id),
      name: asString(run.name),
      appSlug: isRecord(run.app) ? asString(run.app.slug) : "",
      status: asString(run.status),
      conclusion: typeof run.conclusion === "string" ? run.conclusion : null,
      startedAt: asString(run.started_at),
      completedAt: asString(run.completed_at),
      htmlUrl: asString(run.html_url),
      outputTitle: output ? asString(output.title) : "",
      outputSummary: output ? asString(output.summary) : "",
    };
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

/**
 * Deduplicates check runs by name, retaining the newest run for each name.
 *
 * @param runs - Raw check-run entries for a commit.
 * @returns Deduplicated check-run entries.
 */
export function deduplicateCheckRuns(
  runs: readonly CheckRunEntry[],
): CheckRunEntry[] {
  const byName = new Map<string, { entry: CheckRunEntry; order: number }>();
  for (let i = 0; i < runs.length; i++) {
    const entry = runs[i];
    if (!entry) continue;
    const key = entry.name || `__unnamed_${i}`;
    const existing = byName.get(key);
    if (
      !existing ||
      isNewerCheckRun(entry, existing.entry, i, existing.order)
    ) {
      byName.set(key, { entry, order: i });
    }
  }
  return Array.from(byName.values(), (item) => item.entry);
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

  let latestCommitAt: string | undefined;
  if (Array.isArray(parsed.commits) && parsed.commits.length > 0) {
    const last = parsed.commits[parsed.commits.length - 1];
    if (isRecord(last)) {
      latestCommitAt =
        asString(last.committedDate) ||
        asString(last.authoredDate) ||
        undefined;
    }
  }

  return {
    number: asNumber(parsed.number),
    headRefOid: asString(parsed.headRefOid),
    createdAt: asString(parsed.createdAt),
    latestCommitAt,
    comments: parseActorEvents(parsed.comments, "body", "createdAt"),
    reviews: parseActorEvents(parsed.reviews, "state", "submittedAt"),
  };
}

function isCodeRabbitRun(run: CheckRunEntry): boolean {
  return (
    run.appSlug === "coderabbitai" || run.name.toLowerCase() === "coderabbit"
  );
}

function detectCodeRabbitWarning(
  run: CheckRunEntry,
): WaitEvaluation["reviewerWarning"] {
  const combined = `${run.outputTitle}\n${run.outputSummary}`.toLowerCase();
  if (combined.includes("rate limited")) {
    return {
      reviewer: "CodeRabbit",
      kind: "rate-limited",
      detail: run.outputTitle || "Review rate limited",
    };
  }
  if (combined.includes("review paused")) {
    return {
      reviewer: "CodeRabbit",
      kind: "paused",
      detail: run.outputTitle || "Review paused",
    };
  }
  return undefined;
}

function isCodeRabbitCommentInProgress(
  metadata: PrMetadataSnapshot,
  codeRabbitRuns: readonly CheckRunEntry[],
): boolean {
  const crComments = metadata.comments.filter(
    (c) => c.author.toLowerCase() === "coderabbitai",
  );
  const latestComment = crComments[crComments.length - 1];
  if (!latestComment) return false;

  const bodyLower = latestComment.text.toLowerCase();
  if (
    !bodyLower.includes("currently processing new changes") &&
    !bodyLower.includes("review in progress")
  ) {
    return false;
  }

  const commentMs = parseTimestampMs(latestComment.timestamp) ?? 0;
  const latestCrRunMs = codeRabbitRuns.reduce((max, run) => {
    const completedMs = parseTimestampMs(run.completedAt) ?? 0;
    return run.status === "completed" && completedMs > max ? completedMs : max;
  }, 0);
  const latestCrReviewMs = metadata.reviews
    .filter((r) => r.author.toLowerCase() === "coderabbitai")
    .reduce((max, r) => {
      const submittedMs = parseTimestampMs(r.timestamp) ?? 0;
      return submittedMs > max ? submittedMs : max;
    }, 0);

  return commentMs >= latestCrRunMs && commentMs >= latestCrReviewMs;
}

function hasGreptileActivity(metadata: PrMetadataSnapshot): boolean {
  return (
    metadata.comments.some((c) => c.author.toLowerCase() === "greptile-apps") ||
    metadata.reviews.some((r) => r.author.toLowerCase() === "greptile-apps")
  );
}

/**
 * Evaluates check runs, commit statuses, and AI reviewer signals for one poll.
 *
 * @param input - Current poll snapshot and timing parameters.
 * @returns Structured evaluation indicating whether checks or reviewers are still running.
 */
export function evaluateWaitState(input: {
  metadata: PrMetadataSnapshot;
  checkRuns: readonly CheckRunEntry[];
  commitStatuses: readonly CommitStatusEntry[];
  nowMs: number;
  greptileGraceSec: number;
}): WaitEvaluation {
  const deduped = deduplicateCheckRuns(input.checkRuns);
  const pendingChecks: string[] = [];
  const pendingReasons: string[] = [];
  const failedChecks: WaitEvaluation["failedChecks"] = [];
  const failedStatuses: WaitEvaluation["failedStatuses"] = [];
  let passedCount = 0;
  let skippedCount = 0;
  let reviewerWarning: WaitEvaluation["reviewerWarning"];

  for (const run of deduped) {
    if (run.status !== "completed") {
      pendingChecks.push(run.name);
      continue;
    }

    if (isCodeRabbitRun(run)) {
      reviewerWarning = detectCodeRabbitWarning(run) ?? reviewerWarning;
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

  if (
    isCodeRabbitCommentInProgress(
      input.metadata,
      deduped.filter(isCodeRabbitRun),
    )
  ) {
    pendingReasons.push(
      "CodeRabbit walkthrough comment indicates review in progress",
    );
  }

  if (input.greptileGraceSec > 0 && !hasGreptileActivity(input.metadata)) {
    const createdMs = parseTimestampMs(input.metadata.createdAt);
    if (
      createdMs !== undefined &&
      input.nowMs - createdMs < input.greptileGraceSec * 1000
    ) {
      pendingReasons.push("Waiting for Greptile initial review grace window");
    }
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
    reviewerWarning,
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
  unresolvedThreads: number;
  evaluation: WaitEvaluation;
  timedOut: boolean;
}): PrWaitReport {
  const { evaluation, timedOut } = input;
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
  } else if (evaluation.reviewerWarning) {
    status = "reviewer-skipped";
    exitCode = 2;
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
    unresolvedThreads: input.unresolvedThreads,
    totalChecks: evaluation.totalCheckCount,
    passedChecks: evaluation.passedCount,
    skippedChecks: evaluation.skippedCount,
    pendingChecks: evaluation.pendingChecks,
    pendingReasons: evaluation.pendingReasons,
    failedChecks: evaluation.failedChecks,
    failedStatuses: evaluation.failedStatuses,
    reviewerWarning: evaluation.reviewerWarning,
  };
}

function formatHumanReport(report: PrWaitReport): string {
  const lines = [
    `PR #${report.prNumber} (${report.headRefOid.slice(0, 7)}) wait result: ${report.status} (exit ${report.exitCode}, ${report.elapsedSec}s)`,
    `Checks: ${report.passedChecks} passed, ${report.failedChecks.length + report.failedStatuses.length} failed, ${report.skippedChecks} skipped/neutral, ${report.pendingChecks.length} pending (total ${report.totalChecks})`,
    `Unresolved review threads: ${report.unresolvedThreads}`,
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
  if (report.reviewerWarning) {
    lines.push(
      `Reviewer warning: ${report.reviewerWarning.reviewer} (${report.reviewerWarning.kind}) - ${report.reviewerWarning.detail}`,
    );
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
 * Waits for all CI check runs, commit statuses, and AI reviewers on a PR to settle.
 *
 * @param runtime - Pull-request CLI runtime.
 * @param options - Wait command options.
 * @returns Exit code (`0` green, `1` failed, `2` reviewer-skipped, `3` timed-out).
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

  const initialRaw = await execOrThrow(
    runtime,
    "gh",
    ["pr", "view", String(prNumber), "--json", PR_VIEW_INIT_FIELDS],
    `Inspect PR #${prNumber}`,
  );
  const initialMeta = parsePrMetadata(initialRaw);

  if (options.settleSec > 0) {
    const commitMs = initialMeta.latestCommitAt
      ? parseTimestampMs(initialMeta.latestCommitAt)
      : undefined;
    const settleMs = options.settleSec * 1000;
    const remainingSettle =
      commitMs !== undefined
        ? Math.max(0, settleMs - Math.max(0, now() - commitMs))
        : settleMs;
    if (remainingSettle > 0 && now() < deadlineMs) {
      await sleep(Math.min(remainingSettle, deadlineMs - now()));
    }
  }

  let lastHeadSha = initialMeta.headRefOid;
  let stablePolls = 0;

  const pollStep = async (): Promise<number> => {
    const metaRaw = await execOrThrow(
      runtime,
      "gh",
      ["pr", "view", String(prNumber), "--json", PR_VIEW_FIELDS],
      `Inspect PR #${prNumber}`,
    );
    const metadata = parsePrMetadata(metaRaw);
    if (metadata.headRefOid !== lastHeadSha) {
      lastHeadSha = metadata.headRefOid;
      stablePolls = 0;
    }

    const [checksRaw, statusRaw, threadsRaw] = await Promise.all([
      execOrThrow(
        runtime,
        "gh",
        [
          "api",
          "--paginate",
          `repos/{owner}/{repo}/commits/${metadata.headRefOid}/check-runs?per_page=100`,
        ],
        `Query check-runs for PR #${prNumber}`,
      ),
      execOrThrow(
        runtime,
        "gh",
        ["api", `repos/{owner}/{repo}/commits/${metadata.headRefOid}/status`],
        `Query commit status for PR #${prNumber}`,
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
      ),
    ]);

    const evaluation = evaluateWaitState({
      metadata,
      checkRuns: parseCheckRuns(checksRaw),
      commitStatuses: parseCommitStatuses(statusRaw),
      nowMs: now(),
      greptileGraceSec: options.greptileGraceSec,
    });
    const unresolvedThreads = countUnresolvedThreads(threadsRaw);

    if (!evaluation.stillRunning) {
      stablePolls++;
      if (stablePolls >= 2) {
        const report = buildFinalReport({
          prNumber,
          headRefOid: metadata.headRefOid,
          elapsedSec: Math.max(0, Math.round((now() - startMs) / 1000)),
          unresolvedThreads,
          evaluation,
          timedOut: false,
        });
        runtime.writeStdout(
          options.json ? JSON.stringify(report) : formatHumanReport(report),
        );
        return report.exitCode;
      }
    } else {
      stablePolls = 0;
    }

    const remainingMs = deadlineMs - now();
    if (remainingMs <= 0) {
      const report = buildFinalReport({
        prNumber,
        headRefOid: metadata.headRefOid,
        elapsedSec: Math.max(0, Math.round((now() - startMs) / 1000)),
        unresolvedThreads,
        evaluation,
        timedOut: true,
      });
      runtime.writeStdout(
        options.json ? JSON.stringify(report) : formatHumanReport(report),
      );
      return report.exitCode;
    }

    await sleep(Math.min(options.intervalSec * 1000, remainingMs));
    return pollStep();
  };

  return pollStep();
}
