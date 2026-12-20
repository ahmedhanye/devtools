import { describe, expect, test } from "bun:test";
import {
  closeSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDefaultRuntime,
  formatPrCommentsUsage,
  parsePrCommentsArgs,
  runPrCommentsCli,
  type PrCommentsRuntime,
} from "./pr-comments";
import type {
  WorkflowCommandOptions,
  WorkflowCommandResult,
} from "../workflow-runtime/workflow-runtime";

interface RecordedCall {
  cmd: string;
  args: readonly string[];
  opts?: WorkflowCommandOptions;
}

function createMockRuntime(
  handler: (
    cmd: string,
    args: readonly string[],
    opts?: WorkflowCommandOptions,
  ) => WorkflowCommandResult | Promise<WorkflowCommandResult>,
  files: Record<string, string> = {},
) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const calls: RecordedCall[] = [];
  const runtime: PrCommentsRuntime = {
    exec: async (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return handler(cmd, args, opts);
    },
    writeStdout: (msg) => stdout.push(msg),
    writeStderr: (msg) => stderr.push(msg),
    homeDir: "/home/agent",
    readTextFile: (filePath) => files[filePath] ?? null,
    readStdin: () => files["-"] ?? "",
  };
  return { runtime, stdout, stderr, calls };
}

describe("parsePrCommentsArgs & formatPrCommentsUsage", () => {
  test("parses help, list, and reply arguments", () => {
    expect(formatPrCommentsUsage()).toContain("bun run pr:comments list");
    expect(parsePrCommentsArgs(["--help"]).help).toBe(true);
    expect(parsePrCommentsArgs(["list", "-h"]).help).toBe(true);
    expect(parsePrCommentsArgs(["reply", "--help"]).help).toBe(true);
    expect(parsePrCommentsArgs(["list"])).toEqual({
      command: "list",
      prNumber: null,
      help: false,
    });
    expect(parsePrCommentsArgs(["list", "183"])).toEqual({
      command: "list",
      prNumber: 183,
      help: false,
    });
    expect(
      parsePrCommentsArgs([
        "reply",
        "183",
        "999",
        "--body",
        "Fixed",
        "--allow-unpushed",
        "--dry-run",
      ]),
    ).toEqual({
      command: "reply",
      prNumber: 183,
      commentId: 999,
      body: "Fixed",
      bodyFile: "",
      allowUnpushed: true,
      dryRun: true,
      help: false,
    });
    expect(
      parsePrCommentsArgs(["reply", "183", "999", "--body-file", "reply.md"]),
    ).toEqual({
      command: "reply",
      prNumber: 183,
      commentId: 999,
      body: "",
      bodyFile: "reply.md",
      allowUnpushed: false,
      dryRun: false,
      help: false,
    });
  });

  test("rejects invalid subcommands, PR numbers, and mutually exclusive body flags", () => {
    expect(() => parsePrCommentsArgs([])).toThrow(/usage:/);
    expect(() => parsePrCommentsArgs(["bogus"])).toThrow(/usage:/);
    expect(() => parsePrCommentsArgs(["list", "0"])).toThrow(/usage:/);
    expect(() => parsePrCommentsArgs(["list", "183", "extra"])).toThrow(
      /usage:/,
    );
    expect(() => parsePrCommentsArgs(["reply", "0", "123"])).toThrow(/usage:/);
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "123", "--body"]),
    ).toThrow(/usage:/);
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "123", "--body-file"]),
    ).toThrow(/usage:/);
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "123", "--bogus"]),
    ).toThrow(/usage:/);
    expect(() =>
      parsePrCommentsArgs([
        "reply",
        "183",
        "123",
        "--body",
        "hi",
        "--body-file",
        "f.md",
      ]),
    ).toThrow("cannot pass both --body and --body-file");
    expect(() => parsePrCommentsArgs(["reply", "183", "123"])).toThrow(
      /usage:/,
    );
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "123", "--body", ""]),
    ).toThrow("invalid --body: must be non-empty");
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "123", "--body", "   "]),
    ).toThrow("invalid --body: must be non-empty");
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "0", "--body", "hi"]),
    ).toThrow(/usage:/);
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "123", "--batch", "a.json"]),
    ).toThrow(/usage:/);
  });

  test("parses --body '--batch' as single reply instead of entering batch mode", () => {
    expect(
      parsePrCommentsArgs(["reply", "42", "12345", "--body", "--batch"]),
    ).toEqual({
      command: "reply",
      prNumber: 42,
      commentId: 12345,
      body: "--batch",
      bodyFile: "",
      allowUnpushed: false,
      dryRun: false,
      help: false,
    });
  });
});

describe("runPrCommentsCli list", () => {
  test("classifies needs-reply vs awaiting-reviewer, tags outdated threads, and prints review summaries", async () => {
    const pageJson = JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            author: { login: "octocat" },
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  id: "t1",
                  isResolved: false,
                  isOutdated: true,
                  path: "scripts/a.ts",
                  line: null,
                  originalLine: 12,
                  comments: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        databaseId: 101,
                        author: { login: "reviewer" },
                        body: "Please fix this\nSecond line",
                        createdAt: "2026-12-12T00:00:00Z",
                      },
                    ],
                  },
                },
                {
                  id: "t2",
                  isResolved: false,
                  isOutdated: false,
                  path: "scripts/b.ts",
                  line: 25,
                  originalLine: 25,
                  comments: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        databaseId: 201,
                        author: { login: "reviewer" },
                        body: "Check edge case",
                        createdAt: "2026-12-12T00:00:00Z",
                      },
                      {
                        databaseId: 202,
                        author: { login: "OctoCat" },
                        body: "Addressed in abc1234",
                        createdAt: "2026-12-12T00:05:00Z",
                      },
                    ],
                  },
                },
                {
                  id: "t3",
                  isResolved: true,
                  isOutdated: false,
                  path: "scripts/c.ts",
                  line: 3,
                  originalLine: 3,
                  comments: { nodes: [] },
                },
                {
                  id: "t4",
                  isResolved: false,
                  isOutdated: false,
                  path: "scripts/d.ts",
                  line: null,
                  originalLine: null,
                  comments: { nodes: [{}] },
                },
              ],
            },
          },
        },
      },
    });

    const { runtime, stdout } = createMockRuntime((cmd, args) => {
      if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
        return { exitCode: 0, stdout: pageJson, stderr: "" };
      }
      if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            reviews: [
              { state: "COMMENTED", author: { login: "bot" }, body: "   " },
              {
                state: "CHANGES_REQUESTED",
                author: { login: "reviewer" },
                submittedAt: "2026-12-12T01:00:00Z",
                body: "Needs tests",
              },
            ],
          }),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    expect(await runPrCommentsCli(["list", "183"], runtime)).toBe(0);
    const out = stdout.join("\n");
    expect(out).toContain(
      "=== PR #183 Unresolved Threads (3 total: 2 needs-reply, 1 awaiting-reviewer) ===",
    );
    expect(out).toContain("Thread [needs-reply] [outdated] scripts/a.ts:12");
    expect(out).toContain("Thread [awaiting-reviewer] scripts/b.ts:25");
    expect(out).toContain("[dbId=0] @unknown ()");
    expect(out).not.toContain("scripts/c.ts");
    expect(out).toContain("=== Top-Level Review Summaries ===");
    expect(out).toContain("[CHANGES_REQUESTED] @reviewer");
  });

  test("auto-detects PR from current branch, paginates thread comments, and handles empty threads", async () => {
    const firstPage = JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            author: { login: "octocat" },
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  id: "thread-long",
                  isResolved: false,
                  isOutdated: false,
                  path: "scripts/long.ts",
                  line: null,
                  originalLine: null,
                  comments: {
                    pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
                    nodes: [
                      {
                        databaseId: 1,
                        author: { login: "reviewer" },
                        body: "Initial comment",
                        createdAt: "2026-12-12T00:00:00Z",
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    });
    const secondPage = JSON.stringify({
      data: {
        node: {
          comments: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                databaseId: 2,
                author: { login: "octocat" },
                body: "Final paginated reply",
                createdAt: "2026-12-12T00:10:00Z",
              },
            ],
          },
        },
      },
    });

    const { runtime, stdout } = createMockRuntime((cmd, args) => {
      if (cmd === "git" && args[0] === "branch") {
        return { exitCode: 0, stdout: "feat/test\n", stderr: "" };
      }
      if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
        return { exitCode: 0, stdout: "183\n", stderr: "" };
      }
      if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
        const isFollowUp = args.some((a) => a.includes("thread-long"));
        return {
          exitCode: 0,
          stdout: isFollowUp ? secondPage : firstPage,
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
        return { exitCode: 0, stdout: '{"reviews":[]}', stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    expect(await runPrCommentsCli(["list"], runtime)).toBe(0);
    const out = stdout.join("\n");
    expect(out).toContain("Initial comment");
    expect(out).toContain("Final paginated reply");
    expect(out).toContain("Thread [awaiting-reviewer] scripts/long.ts:file");

    // Empty threads and missing PR for branch
    const { runtime: rEmpty, stdout: outEmpty } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "api") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    author: { login: "octocat" },
                    reviewThreads: { nodes: [] },
                  },
                },
              },
            }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: '{"reviews":[]}', stderr: "" };
      },
    );
    expect(await runPrCommentsCli(["list", "183"], rEmpty)).toBe(0);
    expect(outEmpty).toContain("(none)");

    const { runtime: rNoPr, stderr: errNoPr } = createMockRuntime((cmd) => {
      if (cmd === "git")
        return { exitCode: 0, stdout: "feat/none\n", stderr: "" };
      return { exitCode: 0, stdout: "", stderr: "" };
    });
    expect(await runPrCommentsCli(["list"], rNoPr)).toBe(1);
    expect(errNoPr[0]).toContain(
      "no open pull request found for branch: feat/none",
    );

    const { runtime: rPartial, stdout: outPartial } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          if (args.some((a) => a.includes("t-partial-2"))) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({ data: { node: { comments: {} } } }),
              stderr: "",
            };
          }
          const isFollowUp = args.some((a) => a.includes("t-partial"));
          return {
            exitCode: 0,
            stdout: JSON.stringify(
              isFollowUp
                ? { data: {} }
                : {
                    data: {
                      repository: {
                        pullRequest: {
                          author: { login: "octocat" },
                          reviewThreads: {
                            nodes: [
                              {
                                id: "t-partial",
                                isResolved: false,
                                path: "scripts/p.ts",
                                comments: {
                                  pageInfo: {
                                    hasNextPage: true,
                                    endCursor: "c1",
                                  },
                                },
                              },
                              {
                                id: "t-partial-2",
                                isResolved: false,
                                path: "scripts/p2.ts",
                                comments: {
                                  pageInfo: {
                                    hasNextPage: true,
                                    endCursor: "c2",
                                  },
                                },
                              },
                            ],
                          },
                        },
                      },
                    },
                  },
            ),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: '{"reviews":[]}', stderr: "" };
      },
    );
    expect(await runPrCommentsCli(["list", "183"], rPartial)).toBe(0);
    expect(outPartial.join("\n")).toContain(
      "Thread [needs-reply] scripts/p.ts:file",
    );
  });
});

describe("runPrCommentsCli reply", () => {
  test("reads --body-file, enforces unpushed head checks, supports --dry-run, and posts replies", async () => {
    const { runtime: rMissingFile, stderr: errMissing } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "", stderr: "" }),
    );
    expect(
      await runPrCommentsCli(
        ["reply", "183", "55", "--body-file", "missing.md"],
        rMissingFile,
      ),
    ).toBe(1);
    expect(errMissing[0]).toContain("unreadable body file: missing.md");

    const { runtime: rEmptyFile, stderr: errEmpty } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "", stderr: "" }),
      { "empty.md": "" },
    );
    expect(
      await runPrCommentsCli(
        ["reply", "183", "55", "--body-file", "empty.md"],
        rEmptyFile,
      ),
    ).toBe(2);
    expect(errEmpty[0]).toContain("invalid --body: must be non-empty");

    const { runtime: rWhitespaceFile, stderr: errWhitespaceFile } =
      createMockRuntime(() => ({ exitCode: 0, stdout: "", stderr: "" }), {
        "ws.md": "   \n\t  ",
      });
    expect(
      await runPrCommentsCli(
        ["reply", "183", "55", "--body-file", "ws.md"],
        rWhitespaceFile,
      ),
    ).toBe(2);
    expect(errWhitespaceFile[0]).toContain("invalid --body: must be non-empty");

    const { runtime: rUnpushedCurrent, stderr: errUnpushedCurrent } =
      createMockRuntime((cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              headRefName: "183-feat",
              headRefOid: "aaaaaaa1111111",
            }),
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "183-feat\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "rev-parse") {
          return { exitCode: 0, stdout: "bbbbbbb2222222\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      });
    expect(
      await runPrCommentsCli(
        ["reply", "183", "55", "--body", "Done"],
        rUnpushedCurrent,
      ),
    ).toBe(1);
    expect(errUnpushedCurrent[0]).toContain("local HEAD (bbbbbbb)");

    const { runtime: rUnpushedBranch, stderr: errUnpushedBranch } =
      createMockRuntime((cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              headRefName: "183-feat",
              headRefOid: "aaaaaaa1111111",
            }),
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "main\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "show-ref") {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (cmd === "git" && args[0] === "rev-parse") {
          return { exitCode: 0, stdout: "ccccccc3333333\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      });
    expect(
      await runPrCommentsCli(
        ["reply", "183", "55", "--body", "Done"],
        rUnpushedBranch,
      ),
    ).toBe(1);
    expect(errUnpushedBranch[0]).toContain("local branch 183-feat (ccccccc)");

    const {
      runtime: rDry,
      stdout: outDry,
      calls: dryCalls,
    } = createMockRuntime(() => ({ exitCode: 0, stdout: "", stderr: "" }), {
      "reply.md": "Fixed in abc",
    });
    expect(
      await runPrCommentsCli(
        [
          "reply",
          "183",
          "55",
          "--body-file",
          "reply.md",
          "--allow-unpushed",
          "--dry-run",
        ],
        rDry,
      ),
    ).toBe(0);
    expect(dryCalls).toHaveLength(0);
    expect(outDry).toEqual([
      "[dry-run] unpushed-head guard: bypassed (--allow-unpushed)",
      "[dry-run] POST repos/{owner}/{repo}/pulls/183/comments/55/replies",
      "[dry-run] body: Fixed in abc",
    ]);

    const { runtime: rDryMatched, stdout: outDryMatched } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              headRefName: "183-feat",
              headRefOid: "aaaaaaa1111111",
            }),
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "183-feat\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "rev-parse") {
          return { exitCode: 0, stdout: "aaaaaaa1111111\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    );
    expect(
      await runPrCommentsCli(
        ["reply", "183", "55", "--body", "Done", "--dry-run"],
        rDryMatched,
      ),
    ).toBe(0);
    expect(outDryMatched[0]).toBe(
      "[dry-run] unpushed-head guard: passed (local HEAD aaaaaaa matches PR #183 remote head)",
    );

    const { runtime: rDryOtherBranch, stdout: outDryOtherBranch } =
      createMockRuntime((cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              headRefName: "183-feat",
              headRefOid: "aaaaaaa1111111",
            }),
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "main\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "show-ref") {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (cmd === "git" && args[0] === "rev-parse") {
          return { exitCode: 0, stdout: "aaaaaaa1111111\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      });
    expect(
      await runPrCommentsCli(
        ["reply", "183", "55", "--body", "Done", "--dry-run"],
        rDryOtherBranch,
      ),
    ).toBe(0);
    expect(outDryOtherBranch[0]).toBe(
      "[dry-run] unpushed-head guard: passed (local branch 183-feat aaaaaaa matches PR #183 remote head)",
    );

    const { runtime: rDrySkipped, stdout: outDrySkipped } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              headRefName: "remote-only",
              headRefOid: "aaaaaaa1111111",
            }),
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "main\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "show-ref") {
          return { exitCode: 1, stdout: "", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    );
    expect(
      await runPrCommentsCli(
        ["reply", "183", "55", "--body", "Done", "--dry-run"],
        rDrySkipped,
      ),
    ).toBe(0);
    expect(outDrySkipped[0]).toBe(
      "[dry-run] unpushed-head guard: skipped (branch remote-only not present locally)",
    );

    const { runtime: rLive, stdout: outLive } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              headRefName: "183-feat",
              headRefOid: "aaaaaaa1111111",
            }),
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "183-feat\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "rev-parse") {
          return { exitCode: 0, stdout: "aaaaaaa1111111\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    );
    expect(
      await runPrCommentsCli(["reply", "183", "55", "--body", "Done"], rLive),
    ).toBe(0);
    expect(outLive[0]).toBe(
      "Replied to comment 55 on PR #183 (thread left open)",
    );

    const { runtime: rBadPrView, stderr: errBadPrView } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "{}", stderr: "" }),
    );
    expect(
      await runPrCommentsCli(
        ["reply", "183", "55", "--body", "Done"],
        rBadPrView,
      ),
    ).toBe(1);
    expect(errBadPrView[0]).toContain("Unexpected JSON shape");
  });

  test("createDefaultRuntime reads text files, returns null when missing, and reads stdin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pr-comments-test-"));
    const stdinPath = join(dir, "stdin.txt");
    writeFileSync(stdinPath, "piped-via-fd\n", "utf8");
    const fd = openSync(stdinPath, "r");
    try {
      const filePath = join(dir, "reply.md");
      writeFileSync(filePath, "hello\n", "utf8");
      const rt = createDefaultRuntime(undefined, { stdinFd: fd });
      expect(rt.readTextFile(filePath)).toBe("hello\n");
      expect(rt.readTextFile(join(dir, "missing.md"))).toBeNull();
      expect(rt.readStdin()).toBe("piped-via-fd\n");

      const proc = Bun.spawn(
        [
          "bun",
          "-e",
          `import { createDefaultRuntime } from ${JSON.stringify(join(import.meta.dir, "pr-comments.ts"))}; process.stdout.write(createDefaultRuntime().readStdin());`,
        ],
        {
          stdin: new Blob(["piped-default-stdin\n"]),
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const out = await new Response(proc.stdout).text();
      expect(await proc.exited).toBe(0);
      expect(out).toBe("piped-default-stdin\n");
    } finally {
      closeSync(fd);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reply --batch parses, validates, guards unpushed HEAD, supports --dry-run and stdin '-'", async () => {
    expect(
      parsePrCommentsArgs([
        "reply",
        "183",
        "--batch",
        "replies.json",
        "--allow-unpushed",
        "--dry-run",
      ]),
    ).toEqual({
      command: "reply-batch",
      prNumber: 183,
      batchFile: "replies.json",
      allowUnpushed: true,
      dryRun: true,
      help: false,
    });
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "--batch", "a.json", "--body", "x"]),
    ).toThrow(/usage:/);
    expect(() => parsePrCommentsArgs(["reply", "183", "--batch"])).toThrow(
      /usage:/,
    );
    expect(() => parsePrCommentsArgs(["reply", "183", "--batch", ""])).toThrow(
      /usage:/,
    );
    expect(() =>
      parsePrCommentsArgs([
        "reply",
        "183",
        "--batch",
        "--allow-unpushed",
        "--dry-run",
      ]),
    ).toThrow(/usage:/);
    expect(
      parsePrCommentsArgs(["reply", "183", "--batch", "-", "--dry-run"]),
    ).toEqual({
      command: "reply-batch",
      prNumber: 183,
      batchFile: "-",
      allowUnpushed: false,
      dryRun: true,
      help: false,
    });
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "not-a-num", "--body", "x"]),
    ).toThrow(/usage:/);
    expect(() =>
      parsePrCommentsArgs(["reply", "183", "--batch", "a.json", "--bogus"]),
    ).toThrow(/usage:/);

    const payload = JSON.stringify([
      { commentId: 11, body: "Addressed in abc1234" },
      { commentId: 22, body: "False positive: see docs" },
    ]);

    const {
      runtime: rDry,
      stdout: outDry,
      calls: dryCalls,
    } = createMockRuntime(() => ({ exitCode: 0, stdout: "", stderr: "" }), {
      "replies.json": payload,
    });
    expect(
      await runPrCommentsCli(
        [
          "reply",
          "183",
          "--batch",
          "replies.json",
          "--allow-unpushed",
          "--dry-run",
        ],
        rDry,
      ),
    ).toBe(0);
    expect(dryCalls).toHaveLength(0);
    expect(outDry).toEqual([
      "[dry-run] unpushed-head guard: bypassed (--allow-unpushed)",
      "[dry-run] POST repos/{owner}/{repo}/pulls/183/comments/11/replies",
      "[dry-run] body: Addressed in abc1234",
      "[dry-run] POST repos/{owner}/{repo}/pulls/183/comments/22/replies",
      "[dry-run] body: False positive: see docs",
    ]);

    const { runtime: rUnpushed, stderr: errUnpushed } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              headRefName: "183-feat",
              headRefOid: "aaaaaaa1",
            }),
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "183-feat\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "bbbbbbb2\n", stderr: "" };
      },
      { "-": payload },
    );
    expect(
      await runPrCommentsCli(["reply", "183", "--batch", "-"], rUnpushed),
    ).toBe(1);
    expect(errUnpushed[0]).toContain("refusing: local HEAD");

    const {
      runtime: rLive,
      stdout: outLive,
      calls: liveCalls,
    } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "pr") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              headRefName: "183-feat",
              headRefOid: "aaaaaaa1",
            }),
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "183-feat\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "rev-parse") {
          return { exitCode: 0, stdout: "aaaaaaa1\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      { "-": payload },
    );
    expect(
      await runPrCommentsCli(["reply", "183", "--batch", "-"], rLive),
    ).toBe(0);
    expect(outLive).toEqual([
      "Replied to comment 11 on PR #183 (thread left open)",
      "Replied to comment 22 on PR #183 (thread left open)",
    ]);
    expect(
      liveCalls.filter((c) => c.cmd === "gh" && c.args[0] === "api"),
    ).toHaveLength(2);

    const { runtime: rMissing, stderr: errMissing } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(
      await runPrCommentsCli(
        ["reply", "183", "--batch", "missing.json"],
        rMissing,
      ),
    ).toBe(1);
    expect(errMissing[0]).toContain("unreadable batch file");

    const badPayloads = [
      JSON.stringify([]),
      JSON.stringify([{ commentId: 0, body: "x" }]),
      JSON.stringify([{ commentId: 5, body: "" }]),
    ];
    for (const bad of badPayloads) {
      const { runtime: rBad, stderr: errBad } = createMockRuntime(
        () => ({ exitCode: 0, stdout: "", stderr: "" }),
        { "bad.json": bad },
      );
      expect(
        await runPrCommentsCli(
          ["reply", "183", "--batch", "bad.json", "--allow-unpushed"],
          rBad,
        ),
      ).toBe(1);
      expect(errBad[0]).toContain("invalid batch");
    }
  });
});
