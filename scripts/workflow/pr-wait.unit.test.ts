import { describe, expect, test } from "bun:test";
import {
  classifyReviewThreads,
  deduplicateCheckRuns,
  evaluateWaitState,
  parseCheckRuns,
  parseCommitStatuses,
  parsePrMetadata,
  runPrWait,
  type CheckRunEntry,
  type PrWaitReport,
} from "./pr-wait";
import type { CommandResult, PullRequestRuntime } from "./pull-request";

function createFakeWaitRuntime(options: {
  startMs?: number;
  execHandler: (
    cmd: string,
    args: readonly string[],
    pollIndex: number,
  ) => CommandResult;
}): {
  runtime: PullRequestRuntime;
  stdout: string[];
  stderr: string[];
  sleeps: number[];
} {
  let currentMs = options.startMs ?? Date.parse("2026-12-11T07:00:00Z");
  let pollIndex = 0;
  const stdout: string[] = [];
  const stderr: string[] = [];
  const sleeps: number[] = [];

  const runtime: PullRequestRuntime = {
    exec: async (cmd, args) => {
      if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
        pollIndex++;
      }
      return options.execHandler(cmd, args, pollIndex);
    },
    writeStdout: (msg) => stdout.push(msg),
    writeStderr: (msg) => stderr.push(msg),
    homeDir: "/tmp/home",
    fileExists: () => false,
    readText: () => "",
    withTempFile: async (_prefix, _content, fn) => fn("/tmp/fake.md"),
    now: () => currentMs,
    sleep: async (ms) => {
      sleeps.push(ms);
      currentMs += ms;
    },
  };

  return { runtime, stdout, stderr, sleeps };
}

function makePrMetaJson(overrides?: {
  number?: number;
  headRefOid?: string;
}): string {
  return JSON.stringify({
    number: overrides?.number ?? 183,
    state: "OPEN",
    headRefOid: overrides?.headRefOid ?? "aaaa1111bbbb2222",
  });
}

function makeCheckRunsJson(
  runs: Array<
    Partial<{
      id: number;
      name: string;
      status: string;
      conclusion: string | null;
      startedAt: string;
      completedAt: string;
      htmlUrl: string;
    }>
  >,
): string {
  return JSON.stringify({
    check_runs: runs.map((r, idx) => ({
      id: r.id ?? idx + 1,
      name: r.name ?? `Check ${idx + 1}`,
      status: r.status ?? "completed",
      conclusion: r.conclusion === undefined ? "success" : r.conclusion,
      started_at: r.startedAt ?? "2026-12-11T06:55:00Z",
      completed_at: r.completedAt ?? "2026-12-11T06:58:00Z",
      html_url: r.htmlUrl ?? `https://github.com/org/repo/runs/${idx + 1}`,
    })),
  });
}

function makeThreadsJson(
  threads: Array<{
    isResolved?: boolean;
    lastAuthor?: string | null;
  }>,
  prAuthor = "octocat",
): string {
  return JSON.stringify({
    data: {
      repository: {
        pullRequest: {
          author: prAuthor ? { login: prAuthor } : null,
          reviewThreads: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: threads.map((t) => ({
              isResolved: t.isResolved ?? false,
              comments: {
                nodes:
                  t.lastAuthor === undefined
                    ? [{ author: { login: "reviewer" } }]
                    : t.lastAuthor === null
                      ? [{ author: null }]
                      : [{ author: { login: t.lastAuthor } }],
              },
            })),
          },
        },
      },
    },
  });
}

describe("pr-wait parsers and evaluation", () => {
  test("deduplicates check runs by name keeping newest id, timestamp, or order", () => {
    const raw = makeCheckRunsJson([
      {
        id: 10,
        name: "Lint & Format",
        status: "completed",
        conclusion: "cancelled",
      },
      {
        id: 20,
        name: "Lint & Format",
        status: "completed",
        conclusion: "success",
      },
      {
        id: 0,
        name: "Build",
        status: "completed",
        conclusion: "cancelled",
        startedAt: "2026-12-11T06:00:00Z",
      },
      {
        id: 0,
        name: "Build",
        status: "completed",
        conclusion: "success",
        startedAt: "2026-12-11T06:01:00Z",
      },
      {
        id: 0,
        name: "OrderCheck",
        status: "completed",
        conclusion: "failure",
        startedAt: "",
        completedAt: "",
      },
      {
        id: 0,
        name: "OrderCheck",
        status: "completed",
        conclusion: "success",
        startedAt: "",
        completedAt: "",
      },
    ]);
    const deduped = deduplicateCheckRuns(parseCheckRuns(raw));
    expect(deduped).toHaveLength(3);
    expect(deduped.find((r) => r.name === "Lint & Format")?.id).toBe(20);
    expect(deduped.find((r) => r.name === "Build")?.conclusion).toBe("success");
    expect(deduped.find((r) => r.name === "OrderCheck")?.conclusion).toBe(
      "success",
    );
  });

  test("treats empty commit status list as non-pending and rejects invalid metadata", () => {
    expect(parseCommitStatuses("")).toEqual([]);
    expect(() => parsePrMetadata("[]")).toThrow("Invalid PR metadata");

    const statuses = parseCommitStatuses(
      JSON.stringify({ state: "pending", total_count: 0, statuses: [] }),
    );
    expect(statuses).toHaveLength(0);

    const runs: CheckRunEntry[] = parseCheckRuns(
      makeCheckRunsJson([{ name: "Typecheck", conclusion: "success" }]),
    );
    const evalResult = evaluateWaitState({
      checkRuns: runs,
      commitStatuses: statuses,
    });
    expect(evalResult.stillRunning).toBe(false);
    expect(evalResult.passedCount).toBe(1);
  });

  test("classifies open review threads as needs-reply vs awaiting-reviewer by latest author", () => {
    const raw = [
      makeThreadsJson(
        [
          { isResolved: true, lastAuthor: "reviewer" },
          { isResolved: false, lastAuthor: "reviewer" },
          { isResolved: false, lastAuthor: "OctoCat" },
          { isResolved: false, lastAuthor: null },
        ],
        "octocat",
      ),
      makeThreadsJson(
        [{ isResolved: false, lastAuthor: "octocat" }],
        "octocat",
      ),
    ].join("\n");

    expect(classifyReviewThreads(raw)).toEqual({
      unresolvedThreads: 4,
      needsReplyThreads: 2,
      awaitingReviewerThreads: 2,
    });
  });

  test("classifies open thread as needs-reply when comments list is empty or PR author is missing", () => {
    const raw = JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            author: null,
            reviewThreads: {
              nodes: [{ isResolved: false, comments: { nodes: [] } }],
            },
          },
        },
      },
    });
    expect(classifyReviewThreads(raw)).toEqual({
      unresolvedThreads: 1,
      needsReplyThreads: 1,
      awaitingReviewerThreads: 0,
    });
  });
});

describe("runPrWait", () => {
  test("settles from wall-clock start time, waits 30s after checks finish, and exits 0 with thread counts", async () => {
    const { runtime, stdout, sleeps } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "feat/183-test\n", stderr: "" };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
          return { exitCode: 0, stdout: "183\n", stderr: "" };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              { name: "Typecheck", conclusion: "success" },
              { name: "Lint", conclusion: "success" },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              state: "pending",
              total_count: 0,
              statuses: [],
            }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            { isResolved: false, lastAuthor: "reviewer" },
            { isResolved: false, lastAuthor: "octocat" },
          ]),
          stderr: "",
        };
      },
    });

    const code = await runPrWait(runtime, {
      timeoutSec: 1200,
      intervalSec: 60,
      settleSec: 45,
      json: true,
    });
    expect(code).toBe(0);
    expect(sleeps).toEqual([45_000, 30_000]);
    const report = JSON.parse(stdout[0] ?? "{}") as PrWaitReport;
    expect(report.prNumber).toBe(183);
    expect(report.status).toBe("green");
    expect(report.passedChecks).toBe(2);
    expect(report.unresolvedThreads).toBe(2);
    expect(report.needsReplyThreads).toBe(1);
    expect(report.awaitingReviewerThreads).toBe(1);
  });

  test("never fails fast: waits for in-progress checks before reporting all failures (exit 1)", async () => {
    const { runtime, stdout, sleeps } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Lint & Format",
                status: "completed",
                conclusion: "failure",
                htmlUrl: "https://example.com/lint",
              },
              {
                name: "Tests",
                status: pollIndex <= 1 ? "in_progress" : "completed",
                conclusion: pollIndex <= 1 ? null : "success",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              state: "success",
              total_count: 0,
              statuses: [],
            }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            { isResolved: false, lastAuthor: "alice" },
            { isResolved: false, lastAuthor: "bob" },
          ]),
          stderr: "",
        };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 1200,
      intervalSec: 60,
      settleSec: 0,
      json: true,
    });
    expect(code).toBe(1);
    expect(sleeps).toEqual([60_000, 30_000]);
    const report = JSON.parse(stdout[0] ?? "{}") as PrWaitReport;
    expect(report.status).toBe("failed");
    expect(report.failedChecks).toHaveLength(1);
    expect(report.failedChecks[0]?.name).toBe("Lint & Format");
    expect(report.unresolvedThreads).toBe(2);
    expect(report.needsReplyThreads).toBe(2);
    expect(report.awaitingReviewerThreads).toBe(0);
    expect(report.pendingChecks).toHaveLength(0);
  });

  test("handles Detect Changes fan-out gap and head SHA drift", async () => {
    const { runtime, stdout } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          const sha = pollIndex >= 3 ? "cccc3333dddd4444" : "aaaa1111bbbb2222";
          return {
            exitCode: 0,
            stdout: makePrMetaJson({ headRefOid: sha }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          if (pollIndex === 1) {
            return {
              exitCode: 0,
              stdout: makeCheckRunsJson([
                {
                  name: "Detect Changes",
                  status: "completed",
                  conclusion: "success",
                },
              ]),
              stderr: "",
            };
          }
          if (pollIndex === 2) {
            return {
              exitCode: 0,
              stdout: makeCheckRunsJson([
                {
                  name: "Detect Changes",
                  status: "completed",
                  conclusion: "success",
                },
                { name: "Typecheck", status: "in_progress", conclusion: null },
              ]),
              stderr: "",
            };
          }
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Detect Changes",
                status: "completed",
                conclusion: "success",
              },
              { name: "Typecheck", status: "completed", conclusion: "success" },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              state: "success",
              total_count: 0,
              statuses: [],
            }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: makeThreadsJson([]), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 1200,
      intervalSec: 60,
      settleSec: 0,
      json: true,
    });
    expect(code).toBe(0);
    const report = JSON.parse(stdout[0] ?? "{}") as PrWaitReport;
    expect(report.headRefOid).toBe("cccc3333dddd4444");
    expect(report.passedChecks).toBe(2);
  });

  test("ignores skipped/neutral bot check runs instead of returning exit 2", async () => {
    const { runtime, stdout } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              { name: "Typecheck", conclusion: "success" },
              {
                name: "External Reviewer",
                status: "completed",
                conclusion: "neutral",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              state: "success",
              total_count: 0,
              statuses: [],
            }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: makeThreadsJson([]), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 180,
      timeoutSec: 1200,
      intervalSec: 60,
      settleSec: 0,
      json: true,
    });
    expect(code).toBe(0);
    const report = JSON.parse(stdout[0] ?? "{}") as PrWaitReport;
    expect(report.status).toBe("green");
    expect(report.skippedChecks).toBe(1);
    expect(report.passedChecks).toBe(1);
  });

  test("times out with exit 3 when triggered check runs remain pending", async () => {
    const { runtime, stdout } = createFakeWaitRuntime({
      startMs: Date.parse("2026-12-11T07:00:00Z"),
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              { name: "Typecheck", status: "in_progress", conclusion: null },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              state: "pending",
              total_count: 1,
              statuses: [
                { context: "ci/external", state: "pending", target_url: "" },
              ],
            }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            { isResolved: false, lastAuthor: "reviewer" },
          ]),
          stderr: "",
        };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 120,
      intervalSec: 60,
      settleSec: 45,
      json: false,
    });
    expect(code).toBe(3);
    expect(stdout[0]).toContain("wait result: timed-out (exit 3");
    expect(stdout[0]).toContain(
      "Unresolved review threads: 1 (1 needs-reply, 0 awaiting-reviewer)",
    );
    expect(stdout[0]).toContain(
      "2 check(s) still running: Typecheck, ci/external",
    );
  });

  test("formats failed human output and handles branch lookup errors", async () => {
    const { runtime: failedRt, stdout: failedOut } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Lint",
                status: "completed",
                conclusion: null,
                htmlUrl: "https://example.com/lint",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              state: "failure",
              total_count: 1,
              statuses: [
                {
                  context: "deploy/preview",
                  state: "failure",
                  target_url: "https://example.com/deploy",
                },
              ],
            }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            { isResolved: false, lastAuthor: "octocat" },
          ]),
          stderr: "",
        };
      },
    });
    const failedCode = await runPrWait(failedRt, {
      prNumber: 183,
      timeoutSec: 120,
      intervalSec: 60,
      settleSec: 0,
      json: false,
    });
    expect(failedCode).toBe(1);
    expect(failedOut[0]).toContain("Failed checks:");
    expect(failedOut[0]).toContain("Failed commit statuses:");
    expect(failedOut[0]).toContain(
      "Unresolved review threads: 1 (0 needs-reply, 1 awaiting-reviewer)",
    );

    const { runtime: detachedRt } = createFakeWaitRuntime({
      execHandler: () => ({ exitCode: 0, stdout: "\n", stderr: "" }),
    });
    await expect(
      runPrWait(detachedRt, {
        timeoutSec: 60,
        intervalSec: 10,
        settleSec: 0,
        json: false,
      }),
    ).rejects.toThrow("detached HEAD");

    const { runtime: noPrRt } = createFakeWaitRuntime({
      execHandler: (cmd) =>
        cmd === "git"
          ? { exitCode: 0, stdout: "feat/no-pr\n", stderr: "" }
          : { exitCode: 0, stdout: "\n", stderr: "" },
    });
    await expect(
      runPrWait(noPrRt, {
        timeoutSec: 60,
        intervalSec: 10,
        settleSec: 0,
        json: false,
      }),
    ).rejects.toThrow("No open pull request found");
  });
});
