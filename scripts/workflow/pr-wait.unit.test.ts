import { describe, expect, test } from "bun:test";
import {
  deduplicateCheckRuns,
  evaluateWaitState,
  parseCheckRuns,
  parseCommitStatuses,
  parsePrMetadata,
  runPrWait,
  type CheckRunEntry,
  type PrMetadataSnapshot,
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
      if (
        cmd === "gh" &&
        args[0] === "pr" &&
        args[1] === "view" &&
        !args.includes("commits,comments,reviews")
      ) {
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
  createdAt?: string;
  latestCommitAt?: string;
  comments?: Array<{ author: string; body: string; createdAt: string }>;
  reviews?: Array<{ author: string; state: string; submittedAt: string }>;
}): string {
  return JSON.stringify({
    number: overrides?.number ?? 183,
    state: "OPEN",
    headRefOid: overrides?.headRefOid ?? "aaaa1111bbbb2222",
    createdAt: overrides?.createdAt ?? "2026-12-11T06:00:00Z",
    commits: overrides?.latestCommitAt
      ? [{ committedDate: overrides.latestCommitAt }]
      : [{ committedDate: "2026-12-11T06:50:00Z" }],
    comments: (overrides?.comments ?? []).map((c) => ({
      author: { login: c.author },
      body: c.body,
      createdAt: c.createdAt,
    })),
    reviews: (overrides?.reviews ?? []).map((r) => ({
      author: { login: r.author },
      state: r.state,
      submittedAt: r.submittedAt,
    })),
  });
}

function makeCheckRunsJson(
  runs: Array<
    Partial<{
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
    }>
  >,
): string {
  return JSON.stringify({
    check_runs: runs.map((r, idx) => ({
      id: r.id ?? idx + 1,
      name: r.name ?? `Check ${idx + 1}`,
      app: { slug: r.appSlug ?? "github-actions" },
      status: r.status ?? "completed",
      conclusion: r.conclusion === undefined ? "success" : r.conclusion,
      started_at: r.startedAt ?? "2026-12-11T06:55:00Z",
      completed_at: r.completedAt ?? "2026-12-11T06:58:00Z",
      html_url: r.htmlUrl ?? `https://github.com/org/repo/runs/${idx + 1}`,
      output: {
        title: r.outputTitle ?? "",
        summary: r.outputSummary ?? "",
      },
    })),
  });
}

function makeThreadsJson(unresolvedCount: number): string {
  const nodes = Array.from({ length: unresolvedCount }, () => ({
    isResolved: false,
  }));
  return JSON.stringify({
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes,
          },
        },
      },
    },
  });
}

describe("pr-wait parsers and evaluation", () => {
  test("deduplicates check runs by name keeping newest id", () => {
    const raw = [
      makeCheckRunsJson([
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
      ]),
    ].join("\n");
    const deduped = deduplicateCheckRuns(parseCheckRuns(raw));
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.id).toBe(20);
    expect(deduped[0]?.conclusion).toBe("success");
  });

  test("treats empty commit status list as non-pending even when combined state is pending", () => {
    const statuses = parseCommitStatuses(
      JSON.stringify({ state: "pending", total_count: 0, statuses: [] }),
    );
    expect(statuses).toHaveLength(0);

    const meta: PrMetadataSnapshot = parsePrMetadata(
      makePrMetaJson({
        comments: [
          {
            author: "greptile-apps",
            body: "Confidence Score: 5/5",
            createdAt: "2026-12-11T06:05:00Z",
          },
        ],
      }),
    );
    const runs: CheckRunEntry[] = parseCheckRuns(
      makeCheckRunsJson([{ name: "Typecheck", conclusion: "success" }]),
    );
    const evalResult = evaluateWaitState({
      metadata: meta,
      checkRuns: runs,
      commitStatuses: statuses,
      nowMs: Date.parse("2026-12-11T07:00:00Z"),
      greptileGraceSec: 420,
    });
    expect(evalResult.stillRunning).toBe(false);
    expect(evalResult.passedCount).toBe(1);
  });
});

describe("runPrWait", () => {
  test("auto-detects PR from current branch, waits 2 stable polls, and exits 0", async () => {
    const { runtime, stdout } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "feat/183-test\n", stderr: "" };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
          return { exitCode: 0, stdout: "183\n", stderr: "" };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: makePrMetaJson({
              comments: [
                {
                  author: "greptile-apps",
                  body: "Confidence Score: 5/5",
                  createdAt: "2026-12-11T06:05:00Z",
                },
              ],
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              { name: "Typecheck", conclusion: "success" },
              {
                name: "CodeRabbit",
                appSlug: "coderabbitai",
                conclusion: "success",
              },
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
        return { exitCode: 0, stdout: makeThreadsJson(0), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      timeoutSec: 1200,
      intervalSec: 60,
      settleSec: 45,
      greptileGraceSec: 420,
      json: true,
    });
    expect(code).toBe(0);
    const report = JSON.parse(stdout[0] ?? "{}") as PrWaitReport;
    expect(report.prNumber).toBe(183);
    expect(report.status).toBe("green");
    expect(report.passedChecks).toBe(2);
  });

  test("never fails fast: waits for in-progress checks before reporting all failures (exit 1)", async () => {
    const { runtime, stdout } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: makePrMetaJson({
              comments: [
                {
                  author: "greptile-apps",
                  body: "Confidence Score: 3/5",
                  createdAt: "2026-12-11T06:05:00Z",
                },
              ],
            }),
            stderr: "",
          };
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
                name: "CodeRabbit",
                appSlug: "coderabbitai",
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
        return { exitCode: 0, stdout: makeThreadsJson(2), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 1200,
      intervalSec: 60,
      settleSec: 0,
      greptileGraceSec: 420,
      json: true,
    });
    expect(code).toBe(1);
    const report = JSON.parse(stdout[0] ?? "{}") as PrWaitReport;
    expect(report.status).toBe("failed");
    expect(report.failedChecks).toHaveLength(1);
    expect(report.failedChecks[0]?.name).toBe("Lint & Format");
    expect(report.unresolvedThreads).toBe(2);
    expect(report.pendingChecks).toHaveLength(0);
  });

  test("handles Detect Changes fan-out gap and head SHA drift", async () => {
    const { runtime, stdout } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          const sha = pollIndex >= 3 ? "cccc3333dddd4444" : "aaaa1111bbbb2222";
          return {
            exitCode: 0,
            stdout: makePrMetaJson({
              headRefOid: sha,
              comments: [
                {
                  author: "greptile-apps",
                  body: "OK",
                  createdAt: "2026-12-11T06:05:00Z",
                },
              ],
            }),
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
        return { exitCode: 0, stdout: makeThreadsJson(0), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 1200,
      intervalSec: 60,
      settleSec: 0,
      greptileGraceSec: 420,
      json: true,
    });
    expect(code).toBe(0);
    const report = JSON.parse(stdout[0] ?? "{}") as PrWaitReport;
    expect(report.headRefOid).toBe("cccc3333dddd4444");
    expect(report.passedChecks).toBe(2);
  });

  test("detects CodeRabbit rate limit and exits 2", async () => {
    const { runtime, stdout } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: makePrMetaJson({
              comments: [
                {
                  author: "greptile-apps",
                  body: "OK",
                  createdAt: "2026-12-11T06:05:00Z",
                },
              ],
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              { name: "Typecheck", conclusion: "success" },
              {
                name: "CodeRabbit",
                appSlug: "coderabbitai",
                status: "completed",
                conclusion: "neutral",
                outputTitle: "Review rate limited",
                outputSummary: "Result: Rate limited",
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
        return { exitCode: 0, stdout: makeThreadsJson(0), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 180,
      timeoutSec: 1200,
      intervalSec: 60,
      settleSec: 0,
      greptileGraceSec: 420,
      json: true,
    });
    expect(code).toBe(2);
    const report = JSON.parse(stdout[0] ?? "{}") as PrWaitReport;
    expect(report.status).toBe("reviewer-skipped");
    expect(report.reviewerWarning?.kind).toBe("rate-limited");
  });

  test("waits for CodeRabbit in-progress comment and Greptile initial grace, then exits 3 on timeout", async () => {
    const { runtime, stdout } = createFakeWaitRuntime({
      startMs: Date.parse("2026-12-11T07:00:00Z"),
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: makePrMetaJson({
              createdAt: "2026-12-11T06:59:00Z",
              latestCommitAt: "2026-12-11T06:59:50Z",
              comments: [
                {
                  author: "coderabbitai",
                  body: "Currently processing new changes in this PR. This may take a few minutes...",
                  createdAt: "2026-12-11T07:00:10Z",
                },
              ],
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              { name: "Typecheck", conclusion: "success" },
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
        return { exitCode: 0, stdout: makeThreadsJson(0), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 120,
      intervalSec: 60,
      settleSec: 45,
      greptileGraceSec: 420,
      json: false,
    });
    expect(code).toBe(3);
    expect(stdout[0]).toContain("wait result: timed-out (exit 3");
    expect(stdout[0]).toContain("CodeRabbit walkthrough comment");
    expect(stdout[0]).toContain("Greptile initial review grace window");
  });

  test("covers timestamp/order dedupe, commit statuses, paused warning, human formatting, and branch errors", async () => {
    // Timestamp & order deduplication fallbacks when ids are 0 or equal
    const deduped = deduplicateCheckRuns(
      parseCheckRuns(
        JSON.stringify({
          check_runs: [
            {
              id: 0,
              name: "Build",
              status: "completed",
              conclusion: "cancelled",
              started_at: "2026-12-11T06:00:00Z",
            },
            {
              id: 0,
              name: "Build",
              status: "completed",
              conclusion: "success",
              started_at: "2026-12-11T06:01:00Z",
            },
            {
              id: 0,
              name: "OrderCheck",
              status: "completed",
              conclusion: "failure",
              started_at: "",
              completed_at: "",
            },
            {
              id: 0,
              name: "OrderCheck",
              status: "completed",
              conclusion: "success",
              started_at: "",
              completed_at: "",
            },
          ],
        }),
      ),
    );
    expect(deduped.find((r) => r.name === "Build")?.conclusion).toBe("success");
    expect(deduped.find((r) => r.name === "OrderCheck")?.conclusion).toBe(
      "success",
    );

    expect(parseCommitStatuses("")).toEqual([]);
    expect(() => parsePrMetadata("[]")).toThrow("Invalid PR metadata");

    // Human-readable output with failed check, failed commit status, and paused CodeRabbit warning
    const { runtime: failedRt, stdout: failedOut } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: makePrMetaJson({
              reviews: [
                {
                  author: "greptile-apps",
                  state: "COMMENTED",
                  submittedAt: "2026-12-11T06:05:00Z",
                },
                {
                  author: "coderabbitai",
                  state: "COMMENTED",
                  submittedAt: "2026-12-11T06:06:00Z",
                },
              ],
            }),
            stderr: "",
          };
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
              {
                name: "CodeRabbit",
                appSlug: "coderabbitai",
                status: "completed",
                conclusion: "skipped",
                outputTitle: "Review paused",
                outputSummary: "Result: Skipped - Review paused",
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
        return { exitCode: 0, stdout: makeThreadsJson(1), stderr: "" };
      },
    });
    const failedCode = await runPrWait(failedRt, {
      prNumber: 183,
      timeoutSec: 120,
      intervalSec: 60,
      settleSec: 0,
      greptileGraceSec: 420,
      json: false,
    });
    expect(failedCode).toBe(1);
    expect(failedOut[0]).toContain("Failed checks:");
    expect(failedOut[0]).toContain("Failed commit statuses:");
    expect(failedOut[0]).toContain("Reviewer warning: CodeRabbit (paused)");

    // Pending commit status keeps waiting until completed
    const pendingEval = evaluateWaitState({
      metadata: parsePrMetadata(makePrMetaJson()),
      checkRuns: [],
      commitStatuses: [
        {
          context: "ci/external",
          state: "pending",
          targetUrl: "",
        },
      ],
      nowMs: Date.parse("2026-12-11T07:00:00Z"),
      greptileGraceSec: 0,
    });
    expect(pendingEval.stillRunning).toBe(true);
    expect(pendingEval.pendingChecks).toContain("ci/external");

    // Completed CodeRabbit comment and superseded in-progress comment
    const doneCrCommentEval = evaluateWaitState({
      metadata: parsePrMetadata(
        makePrMetaJson({
          comments: [
            {
              author: "coderabbitai",
              body: "Walkthrough summary: all good.",
              createdAt: "2026-12-11T06:10:00Z",
            },
          ],
        }),
      ),
      checkRuns: [],
      commitStatuses: [],
      nowMs: Date.parse("2026-12-11T07:00:00Z"),
      greptileGraceSec: 0,
    });
    expect(doneCrCommentEval.stillRunning).toBe(false);

    const supersededCrEval = evaluateWaitState({
      metadata: parsePrMetadata(
        makePrMetaJson({
          comments: [
            {
              author: "coderabbitai",
              body: "Review in progress...",
              createdAt: "2026-12-11T06:05:00Z",
            },
          ],
          reviews: [
            {
              author: "coderabbitai",
              state: "COMMENTED",
              submittedAt: "2026-12-11T06:10:00Z",
            },
          ],
        }),
      ),
      checkRuns: parseCheckRuns(
        makeCheckRunsJson([
          {
            name: "CodeRabbit",
            appSlug: "coderabbitai",
            status: "completed",
            conclusion: "success",
            completedAt: "2026-12-11T06:10:00Z",
          },
        ]),
      ),
      commitStatuses: [],
      nowMs: Date.parse("2026-12-11T07:00:00Z"),
      greptileGraceSec: 0,
    });
    expect(supersededCrEval.stillRunning).toBe(false);

    // Detached HEAD and missing open PR errors
    const { runtime: detachedRt } = createFakeWaitRuntime({
      execHandler: () => ({ exitCode: 0, stdout: "\n", stderr: "" }),
    });
    await expect(
      runPrWait(detachedRt, {
        timeoutSec: 60,
        intervalSec: 10,
        settleSec: 0,
        greptileGraceSec: 0,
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
        greptileGraceSec: 0,
        json: false,
      }),
    ).rejects.toThrow("No open pull request found");
  });
});
