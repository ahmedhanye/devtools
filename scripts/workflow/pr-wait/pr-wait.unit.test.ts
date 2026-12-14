import { describe, expect, test } from "bun:test";
import {
  classifyReviewThreads,
  deduplicateCheckRuns,
  evaluateWaitState,
  parseCheckRuns,
  parseCommitStatuses,
  parsePrMetadata,
  parseRequiredCheckNames,
  runPrWait,
  type CheckRunEntry,
} from "./pr-wait";
import type {
  CommandResult,
  PullRequestRuntime,
} from "../pull-request/pull-request";

function createFakeWaitRuntime(options: {
  startMs?: number;
  execHandler: (
    cmd: string,
    args: readonly string[],
    pollIndex: number,
  ) => CommandResult;
}): {
  runtime: PullRequestRuntime;
  calls: Array<{ cmd: string; args: readonly string[] }>;
  stdout: string[];
  stderr: string[];
  sleeps: number[];
} {
  let currentMs = options.startMs ?? Date.parse("2026-12-11T07:00:00Z");
  let pollIndex = 0;
  const calls: Array<{ cmd: string; args: readonly string[] }> = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const sleeps: number[] = [];

  const runtime: PullRequestRuntime = {
    exec: async (cmd, args) => {
      calls.push({ cmd, args });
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

  return { runtime, calls, stdout, stderr, sleeps };
}

function makePrMetaJson(overrides?: {
  number?: number;
  headRefOid?: string;
  reviewDecision?: string;
  mergeStateStatus?: string;
  mergeable?: string;
}): string {
  return JSON.stringify({
    number: overrides?.number ?? 183,
    state: "OPEN",
    headRefOid: overrides?.headRefOid ?? "aaaa1111bbbb2222",
    reviewDecision: overrides?.reviewDecision ?? "APPROVED",
    mergeStateStatus: overrides?.mergeStateStatus ?? "CLEAN",
    mergeable: overrides?.mergeable ?? "MERGEABLE",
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
      checkSuiteId: number;
      appSlug: string;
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
      ...(r.checkSuiteId !== undefined
        ? { check_suite: { id: r.checkSuiteId } }
        : {}),
      ...(r.appSlug !== undefined ? { app: { slug: r.appSlug } } : {}),
    })),
  });
}

function makeThreadsJson(
  threads: Array<{
    isResolved?: boolean;
    isOutdated?: boolean;
    path?: string;
    line?: number | null;
    originalLine?: number | null;
    dbId?: number;
    body?: string;
    lastAuthor?: string | null;
    reactions?: Array<{ content: string; userLogin: string | null }>;
  }>,
  prAuthor = "octocat",
  requiredChecks?: Array<{
    typename?: "CheckRun" | "StatusContext";
    name: string;
    isRequired: boolean;
  }>,
): string {
  return JSON.stringify({
    data: {
      repository: {
        pullRequest: {
          author: prAuthor ? { login: prAuthor } : null,
          ...(requiredChecks
            ? {
                commits: {
                  nodes: [
                    {
                      commit: {
                        statusCheckRollup: {
                          contexts: {
                            nodes: requiredChecks.map((rc) =>
                              rc.typename === "StatusContext"
                                ? {
                                    __typename: "StatusContext",
                                    context: rc.name,
                                    isRequired: rc.isRequired,
                                  }
                                : {
                                    __typename: "CheckRun",
                                    name: rc.name,
                                    isRequired: rc.isRequired,
                                  },
                            ),
                          },
                        },
                      },
                    },
                  ],
                },
              }
            : {}),
          reviewThreads: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: threads.map((t, idx) => ({
              isResolved: t.isResolved ?? false,
              isOutdated: t.isOutdated ?? false,
              path: t.path ?? `src/file-${idx}.ts`,
              line: t.line === undefined ? idx + 10 : t.line,
              originalLine:
                t.originalLine === undefined ? idx + 10 : t.originalLine,
              comments: {
                nodes:
                  t.lastAuthor === null
                    ? [
                        {
                          databaseId: t.dbId ?? 1000 + idx,
                          author: null,
                          body: t.body ?? `Comment body ${idx}`,
                        },
                      ]
                    : [
                        {
                          databaseId: t.dbId ?? 1000 + idx,
                          author: { login: t.lastAuthor ?? "reviewer" },
                          body: t.body ?? `Comment body ${idx}`,
                          ...(t.reactions
                            ? {
                                reactions: {
                                  nodes: t.reactions.map((r) => ({
                                    content: r.content,
                                    user:
                                      r.userLogin === null
                                        ? null
                                        : { login: r.userLogin },
                                  })),
                                },
                              }
                            : {}),
                        },
                      ],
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

  test("keeps distinct check suites sharing the same name and deduplicates reruns within a suite", () => {
    const raw = makeCheckRunsJson([
      {
        id: 100,
        name: "Detect Changes",
        status: "completed",
        conclusion: "success",
        checkSuiteId: 1111,
        appSlug: "github-actions",
      },
      {
        id: 101,
        name: "Detect Changes",
        status: "completed",
        conclusion: "failure",
        checkSuiteId: 2222,
        appSlug: "github-actions",
      },
      {
        id: 102,
        name: "Detect Changes",
        status: "completed",
        conclusion: "success",
        checkSuiteId: 1111,
        appSlug: "github-actions",
      },
      {
        id: 200,
        name: "Custom App Check",
        status: "completed",
        conclusion: "failure",
        appSlug: "app-a",
      },
      {
        id: 201,
        name: "Custom App Check",
        status: "completed",
        conclusion: "success",
        appSlug: "app-b",
      },
      {
        id: 300,
        name: "",
        status: "completed",
        conclusion: "success",
        checkSuiteId: 0,
        appSlug: "",
      },
    ]);
    const parsed = parseCheckRuns(raw);
    const deduped = deduplicateCheckRuns(parsed);
    expect(deduped).toHaveLength(5);

    const evaluation = evaluateWaitState({
      checkRuns: parsed,
      commitStatuses: [],
    });
    expect(evaluation.failedChecks).toHaveLength(2);
    expect(evaluation.passedCount).toBe(3);
  });

  test("treats empty commit status list as non-pending and parses PR metadata fields", () => {
    expect(parseCommitStatuses("")).toEqual([]);
    expect(() => parsePrMetadata("[]")).toThrow("Invalid PR metadata");

    const meta = parsePrMetadata(
      makePrMetaJson({
        number: 42,
        headRefOid: "deadbeef1234",
        reviewDecision: "CHANGES_REQUESTED",
        mergeStateStatus: "BLOCKED",
        mergeable: "CONFLICTING",
      }),
    );
    expect(meta).toEqual({
      number: 42,
      headRefOid: "deadbeef1234",
      reviewDecision: "CHANGES_REQUESTED",
      mergeStateStatus: "BLOCKED",
      mergeable: "CONFLICTING",
    });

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

  test("classifies open review threads and captures full details for needs-reply only", () => {
    const raw = [
      makeThreadsJson(
        [
          {
            isResolved: true,
            lastAuthor: "reviewer",
            dbId: 1,
            body: "Resolved comment",
          },
          {
            isResolved: false,
            isOutdated: true,
            path: "src/a.ts",
            line: null,
            originalLine: 42,
            dbId: 101,
            lastAuthor: "reviewer",
            body: "Please handle empty input.",
          },
          {
            isResolved: false,
            path: "src/awaiting.ts",
            line: 7,
            dbId: 102,
            lastAuthor: "OctoCat",
            body: "Author reply — should be omitted from details",
          },
          {
            isResolved: false,
            path: "src/b.ts",
            line: null,
            originalLine: null,
            dbId: 103,
            lastAuthor: null,
            body: "Anonymous finding",
          },
        ],
        "octocat",
      ),
      makeThreadsJson(
        [{ isResolved: false, lastAuthor: "octocat", dbId: 104 }],
        "octocat",
      ),
    ].join("\n");

    const summary = classifyReviewThreads(raw);
    expect(summary.unresolvedThreads).toBe(4);
    expect(summary.needsReplyThreads).toBe(2);
    expect(summary.awaitingReviewerThreads).toBe(2);
    expect(summary.needsReplyDetails).toEqual([
      {
        dbId: 101,
        location: "src/a.ts:42",
        isOutdated: true,
        author: "reviewer",
        body: "Please handle empty input.",
      },
      {
        dbId: 103,
        location: "src/b.ts:file",
        isOutdated: false,
        author: "unknown",
        body: "Anonymous finding",
      },
    ]);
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
      acknowledgedAwaitingThreads: 0,
      unconfirmedAwaitingThreads: 0,
      unconfirmedAwaitingDetails: [],
      needsReplyDetails: [
        {
          dbId: null,
          location: "file",
          isOutdated: false,
          author: "unknown",
          body: "",
        },
      ],
    });
  });

  test("parseRequiredCheckNames collects required CheckRun and StatusContext names", () => {
    const raw = makeThreadsJson([], "octocat", [
      { name: "Lint & Format", isRequired: true },
      { name: "CodeRabbit", isRequired: false },
      { typename: "StatusContext", name: "ci/required", isRequired: true },
      { typename: "StatusContext", name: "ci/optional", isRequired: false },
    ]);
    const required = parseRequiredCheckNames(raw);
    expect(Array.from(required).toSorted()).toEqual([
      "Lint & Format",
      "ci/required",
    ]);
    expect(parseRequiredCheckNames("{}")).toEqual(new Set());
  });

  test("classifyReviewThreads acknowledges only positive non-author reactions and ignores outdated", () => {
    const raw = makeThreadsJson(
      [
        {
          isResolved: false,
          isOutdated: false,
          path: "src/ok-rocket.ts",
          line: 10,
          lastAuthor: "octocat",
          reactions: [{ content: "ROCKET", userLogin: "coderabbitai[bot]" }],
        },
        {
          isResolved: false,
          isOutdated: false,
          path: "src/ok-thumb.ts",
          line: 11,
          lastAuthor: "octocat",
          reactions: [
            { content: "THUMBS_UP", userLogin: "greptile-apps[bot]" },
          ],
        },
        {
          isResolved: false,
          isOutdated: true,
          path: "src/outdated-no-react.ts",
          line: 12,
          lastAuthor: "octocat",
        },
        {
          isResolved: false,
          path: "src/eyes-only.ts",
          line: 13,
          lastAuthor: "octocat",
          reactions: [{ content: "EYES", userLogin: "reviewer" }],
        },
        {
          isResolved: false,
          path: "src/thumbs-down.ts",
          line: 14,
          lastAuthor: "octocat",
          reactions: [{ content: "THUMBS_DOWN", userLogin: "reviewer" }],
        },
        {
          isResolved: false,
          path: "src/self-react.ts",
          line: 15,
          lastAuthor: "octocat",
          reactions: [
            { content: "HEART", userLogin: "OCTOCAT" },
            { content: "ROCKET", userLogin: null },
          ],
        },
      ],
      "octocat",
    );
    const summary = classifyReviewThreads(raw);
    expect(summary.awaitingReviewerThreads).toBe(6);
    expect(summary.acknowledgedAwaitingThreads).toBe(2);
    expect(summary.unconfirmedAwaitingThreads).toBe(4);
    expect(summary.unconfirmedAwaitingDetails.map((t) => t.location)).toEqual([
      "src/outdated-no-react.ts:12",
      "src/eyes-only.ts:13",
      "src/thumbs-down.ts:14",
      "src/self-react.ts:15",
    ]);
    expect(summary.unconfirmedAwaitingDetails[0]?.isOutdated).toBe(true);
  });

  test("evaluateWaitState treats required and github-actions as core checks and third-party non-required as nonRequiredPendingChecks", () => {
    const evaluation = evaluateWaitState({
      checkRuns: [
        {
          id: 1,
          name: "Lint & Format",
          status: "completed",
          conclusion: "success",
          startedAt: "",
          completedAt: "",
          htmlUrl: "",
          appSlug: "github-actions",
        },
        {
          id: 2,
          name: "Actionlint & ShellCheck",
          status: "in_progress",
          conclusion: null,
          startedAt: "",
          completedAt: "",
          htmlUrl: "",
          appSlug: "github-actions",
        },
        {
          id: 3,
          name: "CodeRabbit",
          status: "in_progress",
          conclusion: null,
          startedAt: "",
          completedAt: "",
          htmlUrl: "",
          appSlug: "coderabbitai",
        },
        {
          id: 4,
          name: "Required External",
          status: "in_progress",
          conclusion: null,
          startedAt: "",
          completedAt: "",
          htmlUrl: "",
          appSlug: "external-ci",
        },
        {
          id: 5,
          name: "Greptile Review",
          status: "completed",
          conclusion: "failure",
          startedAt: "",
          completedAt: "",
          htmlUrl: "https://example.com/greptile",
          appSlug: "greptile-apps",
        },
      ],
      commitStatuses: [],
      requiredCheckNames: new Set(["Lint & Format", "Required External"]),
    });

    expect(evaluation.stillRunning).toBe(true);
    expect(evaluation.pendingChecks).toEqual([
      "Actionlint & ShellCheck",
      "Required External",
    ]);
    expect(evaluation.nonRequiredPendingChecks).toEqual(["CodeRabbit"]);
    expect(evaluation.failedChecks).toHaveLength(1);
    expect(evaluation.failedChecks[0]?.name).toBe("Greptile Review");
  });
});

describe("runPrWait", () => {
  test("uses 10s green confirmation poll and outputs bundled plain text with needs-reply details only", async () => {
    const { runtime, calls, stdout, sleeps } = createFakeWaitRuntime({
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
              reviewDecision: "REVIEW_REQUIRED",
              mergeStateStatus: "BLOCKED",
              mergeable: "MERGEABLE",
            }),
            stderr: "",
          };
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
            {
              isResolved: false,
              isOutdated: true,
              path: "src/foo.ts",
              line: 25,
              dbId: 9001,
              lastAuthor: "reviewer",
              body: "Fix this boundary check.\nSecond line.",
            },
            {
              isResolved: false,
              path: "src/already-replied.ts",
              line: 99,
              dbId: 9002,
              lastAuthor: "octocat",
              body: "SECRET_AWAITING_BODY",
            },
          ]),
          stderr: "",
        };
      },
    });

    const code = await runPrWait(runtime, {
      timeoutSec: 1200,
      intervalSec: 15,
      settleSec: 10,
    });
    expect(code).toBe(0);
    expect(sleeps).toEqual([10_000, 10_000]);
    expect(
      calls.some((c) => c.args.some((a) => a.includes("/annotations"))),
    ).toBe(false);

    const output = stdout[0] ?? "";
    expect(output).toContain("PR #183 (aaaa111) wait result: green (exit 0");
    expect(output).toContain(
      "Review: REVIEW_REQUIRED | Merge state: BLOCKED | Mergeable: MERGEABLE",
    );
    expect(output).toContain(
      "Checks: 2 passed, 0 failed, 0 skipped/neutral, 0 pending (total 2)",
    );
    expect(output).toContain(
      "Unresolved review threads: 2 (1 needs-reply, 1 awaiting-reviewer)",
    );
    expect(output).toContain("Needs-reply threads:");
    expect(output).toContain("[dbId=9001] [outdated] src/foo.ts:25 @reviewer:");
    expect(output).toContain("Fix this boundary check.");
    expect(output).toContain("Second line.");
    expect(output).not.toContain("SECRET_AWAITING_BODY");
    expect(output).not.toContain("9002");
  });

  test("exits immediately on failure without confirmation poll and bundles check output and annotations", async () => {
    const { runtime, stdout, sleeps } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (
          cmd === "gh" &&
          args.some((a) => a.includes("check-runs?per_page=100"))
        ) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                id: 555,
                name: "Lint & Format",
                status: "completed",
                conclusion: "failure",
                htmlUrl: "https://example.com/lint",
              },
              {
                id: 556,
                name: "Tests",
                status: pollIndex <= 1 ? "in_progress" : "completed",
                conclusion: pollIndex <= 1 ? null : "success",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.endsWith("/check-runs/555"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              output: {
                title: "Lint failed",
                summary: "1 formatting error found.",
              },
            }),
            stderr: "",
          };
        }
        if (
          cmd === "gh" &&
          args.some((a) => a.includes("/check-runs/555/annotations"))
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              {
                path: "src/index.ts",
                start_line: 12,
                annotation_level: "failure",
                message: "Unexpected any",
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
            { isResolved: false, lastAuthor: "alice", dbId: 201 },
            { isResolved: false, lastAuthor: "bob", dbId: 202 },
          ]),
          stderr: "",
        };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 1200,
      intervalSec: 15,
      settleSec: 0,
    });
    expect(code).toBe(1);
    expect(sleeps).toEqual([15_000]);

    const output = stdout[0] ?? "";
    expect(output).toContain("wait result: failed (exit 1");
    expect(output).toContain(
      "Lint & Format (failure): https://example.com/lint",
    );
    expect(output).toContain("Title: Lint failed");
    expect(output).toContain("Summary: 1 formatting error found.");
    expect(output).toContain("src/index.ts:12 [failure] Unexpected any");
    expect(output).toContain(
      "Unresolved review threads: 2 (2 needs-reply, 0 awaiting-reviewer)",
    );
  });

  test("exits immediately without confirmation poll when only commit statuses fail", async () => {
    const { runtime, calls, stdout, sleeps } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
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
        return { exitCode: 0, stdout: makeThreadsJson([]), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 120,
      intervalSec: 15,
      settleSec: 0,
    });
    expect(code).toBe(1);
    expect(sleeps).toEqual([]);
    expect(
      calls.some((c) => c.args.some((a) => a.includes("/annotations"))),
    ).toBe(false);
    expect(stdout[0]).not.toContain("Failed checks:");
    expect(stdout[0]).toContain("Failed commit statuses:");
    expect(stdout[0]).toContain(
      "deploy/preview (failure): https://example.com/deploy",
    );
  });

  test("handles non-array annotations, default annotation level, missing url, and non-outdated thread without dbId", async () => {
    const { runtime, stdout } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (
          cmd === "gh" &&
          args.some((a) => a.includes("check-runs?per_page=100"))
        ) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                id: 901,
                name: "NoUrlCheck",
                status: "completed",
                conclusion: "failure",
                htmlUrl: "",
              },
              {
                id: 902,
                name: "NonArrayAnn",
                status: "completed",
                conclusion: "failure",
                htmlUrl: "https://example.com/non-array",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.endsWith("/check-runs/901"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ output: { title: "Check output" } }),
            stderr: "",
          };
        }
        if (
          cmd === "gh" &&
          args.some((a) => a.includes("/check-runs/901/annotations"))
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              {
                path: "src/warn.ts",
                start_line: 3,
                message: "Default level message",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.endsWith("/check-runs/902"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ output: { title: "Bad annotations" } }),
            stderr: "",
          };
        }
        if (
          cmd === "gh" &&
          args.some((a) => a.includes("/check-runs/902/annotations"))
        ) {
          return { exitCode: 0, stdout: "{}", stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            data: {
              repository: {
                pullRequest: {
                  author: { login: "octocat" },
                  reviewThreads: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        isResolved: false,
                        isOutdated: false,
                        path: "src/live.ts",
                        line: 14,
                        originalLine: 14,
                        comments: {
                          nodes: [
                            {
                              author: { login: "reviewer" },
                              body: "Needs attention.",
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          }),
          stderr: "",
        };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 120,
      intervalSec: 15,
      settleSec: 0,
    });
    expect(code).toBe(1);
    const output = stdout[0] ?? "";
    expect(output).toContain("  - NoUrlCheck (failure)\n");
    expect(output).toContain("src/warn.ts:3 [notice] Default level message");
    expect(output).toContain(
      "NonArrayAnn (failure): https://example.com/non-array",
    );
    expect(output).toContain("Title: Bad annotations");
    expect(output).toContain("  - src/live.ts:14 @reviewer:");
    expect(output).not.toContain("[dbId=");
    expect(output).not.toContain("[outdated]");
  });

  test("skips failed-check enrichment when deadline expires before enrichFailedChecks", async () => {
    const startMs = Date.parse("2026-12-11T07:00:00Z");
    let clockMs = startMs;
    const calls: string[][] = [];
    const { runtime: baseRt } = createFakeWaitRuntime({
      startMs,
      execHandler: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    });
    const out: string[] = [];
    const rt: PullRequestRuntime = {
      ...baseRt,
      now: () => clockMs,
      writeStdout: (msg) => out.push(msg),
      exec: async (cmd, args) => {
        calls.push([cmd, ...args]);
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (
          cmd === "gh" &&
          args.some((a) => a.includes("check-runs?per_page=100"))
        ) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                id: 999,
                name: "LateFailure",
                status: "completed",
                conclusion: "failure",
                htmlUrl: "https://example.com/late",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          clockMs = startMs + 30_000;
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: makeThreadsJson([]), stderr: "" };
      },
    };

    const code = await runPrWait(rt, {
      prNumber: 183,
      timeoutSec: 30,
      intervalSec: 15,
      settleSec: 0,
    });
    expect(code).toBe(1);
    expect(
      calls.some((args) => args.some((a) => a.includes("/check-runs/999"))),
    ).toBe(false);
    expect(out[0]).toContain("LateFailure (failure): https://example.com/late");
    expect(out[0]).not.toContain("Title:");
  });

  test("falls back gracefully when failed-check annotation fetch errors", async () => {
    const { runtime, stdout, sleeps } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (
          cmd === "gh" &&
          args.some((a) => a.includes("check-runs?per_page=100"))
        ) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                id: 777,
                name: "CodeQL",
                status: "completed",
                conclusion: "failure",
                htmlUrl: "https://example.com/codeql",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/check-runs/777"))) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "HTTP 502 Bad Gateway",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: makeThreadsJson([]), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 120,
      intervalSec: 15,
      settleSec: 0,
    });
    expect(code).toBe(1);
    expect(sleeps).toEqual([]);
    const output = stdout[0] ?? "";
    expect(output).toContain("CodeQL (failure): https://example.com/codeql");
    expect(output).not.toContain("Title:");

    const { runtime: emptyRt, stdout: emptyOut } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (
          cmd === "gh" &&
          args.some((a) => a.includes("check-runs?per_page=100"))
        ) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              { id: 888, name: "EmptyFail", conclusion: "failure" },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.endsWith("/check-runs/888"))) {
          return { exitCode: 0, stdout: "{}", stderr: "" };
        }
        if (
          cmd === "gh" &&
          args.some((a) => a.includes("/check-runs/888/annotations"))
        ) {
          return { exitCode: 0, stdout: "[]", stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: makeThreadsJson([]), stderr: "" };
      },
    });
    expect(
      await runPrWait(emptyRt, {
        prNumber: 183,
        timeoutSec: 120,
        intervalSec: 15,
        settleSec: 0,
      }),
    ).toBe(1);
    expect(emptyOut[0]).toContain("EmptyFail (failure)");
    expect(emptyOut[0]).not.toContain("Title:");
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
      intervalSec: 15,
      settleSec: 0,
    });
    expect(code).toBe(0);
    expect(stdout[0]).toContain("PR #183 (cccc333) wait result: green");
    expect(stdout[0]).toContain("Checks: 2 passed");
  });

  test("resets green confirmation poll count when head SHA drifts between consecutive green polls", async () => {
    const { runtime, calls, stdout, sleeps } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          const sha = pollIndex === 1 ? "aaaa1111bbbb2222" : "bbbb2222cccc3333";
          return {
            exitCode: 0,
            stdout: makePrMetaJson({ headRefOid: sha }),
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
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: makeThreadsJson([]), stderr: "" };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 1200,
      intervalSec: 15,
      settleSec: 0,
    });
    expect(code).toBe(0);
    expect(
      calls.filter(
        (c) => c.cmd === "gh" && c.args[0] === "pr" && c.args[1] === "view",
      ),
    ).toHaveLength(3);
    expect(sleeps).toEqual([10_000, 10_000]);
    expect(stdout[0]).toContain("PR #183 (bbbb222) wait result: green");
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
      intervalSec: 15,
      settleSec: 0,
    });
    expect(code).toBe(0);
    expect(stdout[0]).toContain("wait result: green");
    expect(stdout[0]).toContain("1 passed, 0 failed, 1 skipped/neutral");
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
            { isResolved: false, lastAuthor: "reviewer", dbId: 301 },
          ]),
          stderr: "",
        };
      },
    });

    const code = await runPrWait(runtime, {
      prNumber: 183,
      timeoutSec: 60,
      intervalSec: 15,
      settleSec: 10,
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

  test("formats failed statuses with empty metadata defaults and handles branch lookup errors", async () => {
    const { runtime: failedRt, stdout: failedOut } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: 183,
              headRefOid: "aaaa1111bbbb2222",
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                id: 0,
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
            { isResolved: false, lastAuthor: "octocat", dbId: 401 },
          ]),
          stderr: "",
        };
      },
    });
    const failedCode = await runPrWait(failedRt, {
      prNumber: 183,
      timeoutSec: 120,
      intervalSec: 15,
      settleSec: 0,
    });
    expect(failedCode).toBe(1);
    expect(failedOut[0]).toContain(
      "Review: NONE | Merge state: UNKNOWN | Mergeable: UNKNOWN",
    );
    expect(failedOut[0]).toContain("Failed checks:");
    expect(failedOut[0]).toContain("Failed commit statuses:");
    expect(failedOut[0]).toContain(
      "Unresolved review threads: 1 (0 needs-reply, 1 awaiting-reviewer)",
    );
    expect(failedOut[0]).not.toContain("Needs-reply threads:");

    const { runtime: detachedRt } = createFakeWaitRuntime({
      execHandler: () => ({ exitCode: 0, stdout: "\n", stderr: "" }),
    });
    await expect(
      runPrWait(detachedRt, {
        timeoutSec: 60,
        intervalSec: 15,
        settleSec: 0,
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
        intervalSec: 15,
        settleSec: 0,
      }),
    ).rejects.toThrow("No open pull request found");
  });

  test("returns exit 3 with timed-out report when deadline expires before or during a poll command", async () => {
    const startMs = Date.parse("2026-12-11T07:00:00Z");
    const { runtime: immediateRt, stdout: immediateOut } =
      createFakeWaitRuntime({
        startMs,
        execHandler: () => ({ exitCode: 0, stdout: "", stderr: "" }),
      });
    const immediateCode = await runPrWait(immediateRt, {
      prNumber: 183,
      timeoutSec: 0,
      intervalSec: 10,
      settleSec: 0,
    });
    expect(immediateCode).toBe(3);
    expect(immediateOut[0]).toContain("wait result: timed-out (exit 3");
    expect(immediateOut[0]).toContain(
      "Review: NONE | Merge state: UNKNOWN | Mergeable: UNKNOWN",
    );

    const { runtime: cmdTimeoutRt, stdout: cmdTimeoutOut } =
      createFakeWaitRuntime({
        startMs,
        execHandler: () => ({
          exitCode: 124,
          stdout: "",
          stderr: "Command timed out after 1000ms",
          timedOut: true,
        }),
      });
    const cmdTimeoutCode = await runPrWait(cmdTimeoutRt, {
      prNumber: 183,
      timeoutSec: 30,
      intervalSec: 10,
      settleSec: 0,
    });
    expect(cmdTimeoutCode).toBe(3);
    expect(cmdTimeoutOut[0]).toContain("wait result: timed-out (exit 3");
    expect(cmdTimeoutOut[0]).toContain(
      "Review: NONE | Merge state: UNKNOWN | Mergeable: UNKNOWN",
    );

    const { runtime: errRt } = createFakeWaitRuntime({
      startMs,
      execHandler: () => ({
        exitCode: 1,
        stdout: "",
        stderr: "HTTP 500",
      }),
    });
    await expect(
      runPrWait(errRt, {
        prNumber: 183,
        timeoutSec: 30,
        intervalSec: 10,
        settleSec: 0,
      }),
    ).rejects.toThrow("HTTP 500");

    let clockMs = startMs;
    const midPollRt: PullRequestRuntime = {
      ...immediateRt,
      now: () => clockMs,
      sleep: async (ms) => {
        clockMs += ms;
      },
      exec: async (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              { name: "Build", status: "in_progress", conclusion: null },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          clockMs = startMs + 31_000;
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "pending", statuses: [] }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: makeThreadsJson([]), stderr: "" };
      },
    };
    const midPollOut: string[] = [];
    midPollRt.writeStdout = (msg) => midPollOut.push(msg);
    const midPollCode = await runPrWait(midPollRt, {
      prNumber: 183,
      timeoutSec: 30,
      intervalSec: 10,
      settleSec: 0,
    });
    expect(midPollCode).toBe(3);
    expect(midPollOut[0]).toContain("wait result: timed-out (exit 3");
    expect(midPollOut[0]).toContain("1 check(s) still running: Build");
  });

  test("returns exit 3 without calling gh api when gh pr view finishes at or after deadlineMs", async () => {
    const startMs = Date.parse("2026-12-11T07:00:00Z");
    let clockMs = startMs;
    const calls: string[][] = [];
    const { runtime: baseRt } = createFakeWaitRuntime({
      startMs,
      execHandler: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    });
    const out: string[] = [];
    const rt: PullRequestRuntime = {
      ...baseRt,
      now: () => clockMs,
      writeStdout: (msg) => out.push(msg),
      exec: async (cmd, args) => {
        calls.push([cmd, ...args]);
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          clockMs = startMs + 30_000;
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const code = await runPrWait(rt, {
      prNumber: 183,
      timeoutSec: 30,
      intervalSec: 10,
      settleSec: 0,
    });

    expect(code).toBe(3);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slice(0, 3)).toEqual(["gh", "pr", "view"]);
    expect(out[0]).toContain("wait result: timed-out (exit 3");
  });

  test("Entry Phase A: fresh PR waits for slow non-required bot check up to commentWaitSec, catches new comment or warns on expiry", async () => {
    // (i) CodeRabbit posts a comment mid-window -> exits 0 immediately with Needs-reply threads
    const {
      runtime: commentRuntime,
      stdout: commentOut,
      sleeps: commentSleeps,
    } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Typecheck",
                status: "completed",
                conclusion: "success",
                appSlug: "github-actions",
              },
              {
                name: "CodeRabbit",
                status: "in_progress",
                conclusion: null,
                appSlug: "coderabbitai",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson(
            pollIndex >= 3
              ? [
                  {
                    isResolved: false,
                    path: "src/app.ts",
                    line: 10,
                    dbId: 7001,
                    lastAuthor: "coderabbitai",
                    body: "Please add a guard.",
                  },
                ]
              : [],
            "octocat",
            [{ name: "Typecheck", isRequired: true }],
          ),
          stderr: "",
        };
      },
    });
    const commentCode = await runPrWait(commentRuntime, {
      prNumber: 191,
      timeoutSec: 600,
      intervalSec: 15,
      settleSec: 0,
      commentWaitSec: 120,
    });
    expect(commentCode).toBe(0);
    expect(commentSleeps).toEqual([10_000, 15_000]);
    expect(commentOut[0]).toContain("Needs-reply threads:");
    expect(commentOut[0]).toContain("[dbId=7001]");

    // (ii) CodeRabbit finishes with 0 comments -> exits 0 early without warnings
    const {
      runtime: earlyRuntime,
      stdout: earlyOut,
      sleeps: earlySleeps,
    } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Typecheck",
                status: "completed",
                conclusion: "success",
                appSlug: "github-actions",
              },
              {
                name: "CodeRabbit",
                status: pollIndex >= 3 ? "completed" : "in_progress",
                conclusion: pollIndex >= 3 ? "success" : null,
                appSlug: "coderabbitai",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([], "octocat", [
            { name: "Typecheck", isRequired: true },
          ]),
          stderr: "",
        };
      },
    });
    expect(
      await runPrWait(earlyRuntime, {
        prNumber: 191,
        timeoutSec: 600,
        intervalSec: 15,
        settleSec: 0,
        commentWaitSec: 120,
      }),
    ).toBe(0);
    expect(earlySleeps).toEqual([10_000, 15_000]);
    expect(earlyOut[0]).not.toContain("Warnings:");

    // (iii) CodeRabbit stays in_progress past commentWaitSec -> exits 0 with Warnings (not exit 3)
    const {
      runtime: warnRuntime,
      stdout: warnOut,
      sleeps: warnSleeps,
    } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Typecheck",
                status: "completed",
                conclusion: "success",
                appSlug: "github-actions",
              },
              {
                name: "CodeRabbit",
                status: "in_progress",
                conclusion: null,
                appSlug: "coderabbitai",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([], "octocat", [
            { name: "Typecheck", isRequired: true },
          ]),
          stderr: "",
        };
      },
    });
    const warnCode = await runPrWait(warnRuntime, {
      prNumber: 191,
      timeoutSec: 600,
      intervalSec: 15,
      settleSec: 0,
      commentWaitSec: 30,
    });
    expect(warnCode).toBe(0);
    expect(warnSleeps).toEqual([10_000, 15_000, 15_000]);
    expect(warnOut[0]).toContain("wait result: green (exit 0");
    expect(warnOut[0]).toContain("Warnings:");
    expect(warnOut[0]).toContain(
      "Non-required check(s) still running: CodeRabbit",
    );
  });

  test("Entry Phase B: reply-only cycle enters comment window when checks are green and settles on reply, reaction, or expiry", async () => {
    // (i) Outdated thread with no reaction still waits and catches follow-up rejection
    const {
      runtime: rejectRt,
      stdout: rejectOut,
      sleeps: rejectSleeps,
    } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Typecheck",
                conclusion: "success",
                appSlug: "github-actions",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            pollIndex >= 3
              ? {
                  isResolved: false,
                  isOutdated: true,
                  path: "site/install.mdx",
                  line: 36,
                  dbId: 4903325004,
                  lastAuthor: "coderabbitai",
                  body: "Not marking as addressed yet.",
                }
              : {
                  isResolved: false,
                  isOutdated: true,
                  path: "site/install.mdx",
                  line: 36,
                  lastAuthor: "octocat",
                },
          ]),
          stderr: "",
        };
      },
    });
    expect(
      await runPrWait(rejectRt, {
        prNumber: 187,
        timeoutSec: 600,
        intervalSec: 15,
        settleSec: 0,
        commentWaitSec: 120,
      }),
    ).toBe(0);
    expect(rejectSleeps).toEqual([10_000, 15_000]);
    expect(rejectOut[0]).toContain("[dbId=4903325004]");
    expect(rejectOut[0]).not.toContain("Warnings:");

    // (ii) Positive reaction settles immediately without warnings
    const {
      runtime: reactRt,
      stdout: reactOut,
      sleeps: reactSleeps,
    } = createFakeWaitRuntime({
      execHandler: (cmd, args, pollIndex) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Typecheck",
                conclusion: "success",
                appSlug: "github-actions",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            {
              isResolved: false,
              path: "README.md",
              line: 10,
              lastAuthor: "octocat",
              reactions:
                pollIndex >= 3
                  ? [{ content: "ROCKET", userLogin: "coderabbitai[bot]" }]
                  : [],
            },
          ]),
          stderr: "",
        };
      },
    });
    expect(
      await runPrWait(reactRt, {
        prNumber: 187,
        timeoutSec: 600,
        intervalSec: 15,
        settleSec: 0,
        commentWaitSec: 120,
      }),
    ).toBe(0);
    expect(reactSleeps).toEqual([10_000, 15_000]);
    expect(reactOut[0]).not.toContain("Warnings:");

    // (iii) Window expires with unconfirmed thread -> exits 0 with warning listing location
    const {
      runtime: silentRt,
      stdout: silentOut,
      sleeps: silentSleeps,
    } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Typecheck",
                conclusion: "success",
                appSlug: "github-actions",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            {
              isResolved: false,
              isOutdated: true,
              path: "src/foo.ts",
              line: 22,
              lastAuthor: "octocat",
            },
          ]),
          stderr: "",
        };
      },
    });
    expect(
      await runPrWait(silentRt, {
        prNumber: 187,
        timeoutSec: 600,
        intervalSec: 15,
        settleSec: 0,
        commentWaitSec: 30,
      }),
    ).toBe(0);
    expect(silentSleeps).toEqual([10_000, 15_000, 15_000]);
    expect(silentOut[0]).toContain("Warnings:");
    expect(silentOut[0]).toContain(
      "1 awaiting-reviewer thread(s) still unconfirmed after 30s comment wait: [outdated] src/foo.ts:22",
    );
  });

  test("Entry Phase C & --comment-wait 0: exits after 10s confirmation poll when settled or disabled", async () => {
    const { runtime, stdout, sleeps } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Typecheck",
                conclusion: "success",
                appSlug: "github-actions",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            {
              isResolved: false,
              path: "src/settled.ts",
              line: 5,
              lastAuthor: "octocat",
              reactions: [
                { content: "THUMBS_UP", userLogin: "greptile-apps[bot]" },
              ],
            },
          ]),
          stderr: "",
        };
      },
    });
    expect(
      await runPrWait(runtime, {
        prNumber: 187,
        timeoutSec: 600,
        intervalSec: 15,
        settleSec: 10,
        commentWaitSec: 120,
      }),
    ).toBe(0);
    expect(sleeps).toEqual([10_000, 10_000]);
    expect(stdout[0]).not.toContain("Warnings:");

    // Overall timeout expiring during comment window after core CI passed exits 0 with warning (not exit 3)
    const {
      runtime: deadlineRt,
      stdout: deadlineOut,
      sleeps: deadlineSleeps,
    } = createFakeWaitRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Typecheck",
                conclusion: "success",
                appSlug: "github-actions",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            {
              isResolved: false,
              path: "src/a.ts",
              line: 1,
              lastAuthor: "octocat",
            },
          ]),
          stderr: "",
        };
      },
    });
    expect(
      await runPrWait(deadlineRt, {
        prNumber: 187,
        timeoutSec: 20,
        intervalSec: 15,
        settleSec: 0,
        commentWaitSec: 120,
      }),
    ).toBe(0);
    expect(deadlineSleeps).toEqual([10_000, 10_000]);
    expect(deadlineOut[0]).toContain("wait result: green (exit 0");
    expect(deadlineOut[0]).toContain("Warnings:");

    // Overall deadline expiring on the first green poll (before confirmation sleep) still exits 0 with warning
    const firstPollStart = Date.parse("2026-12-11T07:00:00Z");
    let firstPollClock = firstPollStart;
    const firstPollOut: string[] = [];
    const { runtime: baseFirstRt } = createFakeWaitRuntime({
      startMs: firstPollStart,
      execHandler: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    });
    const firstPollRt: PullRequestRuntime = {
      ...baseFirstRt,
      now: () => firstPollClock,
      writeStdout: (msg) => firstPollOut.push(msg),
      exec: async (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return { exitCode: 0, stdout: makePrMetaJson(), stderr: "" };
        }
        if (cmd === "gh" && args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: makeCheckRunsJson([
              {
                name: "Typecheck",
                conclusion: "success",
                appSlug: "github-actions",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args.some((a) => a.includes("/status"))) {
          firstPollClock = firstPollStart + 10_000;
          return {
            exitCode: 0,
            stdout: JSON.stringify({ state: "success", statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: makeThreadsJson([
            {
              isResolved: false,
              path: "src/a.ts",
              line: 1,
              lastAuthor: "octocat",
            },
          ]),
          stderr: "",
        };
      },
    };
    expect(
      await runPrWait(firstPollRt, {
        prNumber: 187,
        timeoutSec: 10,
        intervalSec: 15,
        settleSec: 0,
        commentWaitSec: 120,
      }),
    ).toBe(0);
    expect(firstPollOut[0]).toContain("wait result: green (exit 0");
    expect(firstPollOut[0]).toContain("Warnings:");
  });
});
