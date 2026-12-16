import { describe, expect, test } from "bun:test";
import {
  checkProjectScope,
  ensureProjectItemIds,
  fetchProjectStatusSnapshot,
  formatDryRunLines,
  formatProjectStatusUsage,
  isGraphqlScopeError,
  parseProjectStatusArgs,
  PROJECT_NUMBER,
  runProjectStatusCli,
  updateProjectStatus,
  type ProjectStatusSnapshot,
} from "./project-status";
import type {
  WorkflowCommandOptions,
  WorkflowCommandResult,
  WorkflowIoRuntime,
} from "../workflow-runtime/workflow-runtime";

interface ExecCall {
  cmd: string;
  args: readonly string[];
  opts?: WorkflowCommandOptions;
}

function createMockRuntime(
  execImpl: (
    cmd: string,
    args: readonly string[],
    opts?: WorkflowCommandOptions,
  ) => WorkflowCommandResult | Promise<WorkflowCommandResult>,
) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const calls: ExecCall[] = [];
  const runtime: WorkflowIoRuntime = {
    exec: async (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return execImpl(cmd, args, opts);
    },
    writeStdout: (msg) => stdout.push(msg),
    writeStderr: (msg) => stderr.push(msg),
    homeDir: "/home/agent",
  };
  return { runtime, stdout, stderr, calls };
}

describe("project-status CLI parsing and dry-run", () => {
  test("parses valid args, flags, and --help", () => {
    expect(parseProjectStatusArgs(["--help"]).help).toBe(true);
    expect(parseProjectStatusArgs(["-h"]).help).toBe(true);
    expect(
      parseProjectStatusArgs([
        "183",
        "In Progress",
        "--with-parent",
        "--dry-run",
      ]),
    ).toEqual({
      issueNumber: 183,
      status: "In Progress",
      withParent: true,
      dryRun: true,
      help: false,
    });
  });

  test("rejects invalid flags, missing args, and unknown statuses", () => {
    expect(() => parseProjectStatusArgs(["183"])).toThrow(
      formatProjectStatusUsage(),
    );
    expect(() => parseProjectStatusArgs(["abc", "Todo"])).toThrow(
      formatProjectStatusUsage(),
    );
    expect(() => parseProjectStatusArgs(["183", "Todo", "--bogus"])).toThrow(
      formatProjectStatusUsage(),
    );
    expect(() => parseProjectStatusArgs(["183", "Blocked"])).toThrow(
      "invalid status: Blocked",
    );
  });

  test("formats dry-run lines for Done, In Progress, and --with-parent", () => {
    expect(formatDryRunLines(183, "In Progress", true)).toEqual([
      '[dry-run] Would set native status of #183 to "In progress"',
      `[dry-run] Would set #183 to "In Progress" on Project #${PROJECT_NUMBER} (47fc9ee4)`,
      '[dry-run] Would also check parent Spec of #183 and set to "In Progress" if present',
    ]);
    expect(formatDryRunLines(183, "Done", false)).toEqual([
      '[dry-run] Would set native status of #183 to "Done" only if already closed',
      `[dry-run] Would set #183 to "Done" on Project #${PROJECT_NUMBER} (98236657)`,
    ]);
  });

  test("runProjectStatusCli handles --help, --dry-run, and runtime errors", async () => {
    const { runtime: rHelp, stdout: outHelp } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(await runProjectStatusCli(["--help"], rHelp)).toBe(0);
    expect(outHelp[0]).toContain("bun run project:status");

    const {
      runtime: rDry,
      stdout: outDry,
      calls: callsDry,
    } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(
      await runProjectStatusCli(["183", "In Review", "--dry-run"], rDry),
    ).toBe(0);
    expect(callsDry).toHaveLength(0);
    expect(outDry).toEqual([
      '[dry-run] Would set native status of #183 to "In review"',
      '[dry-run] Would set #183 to "In Review" on Project #8 (27903ead)',
    ]);

    const { runtime: rErr, stderr: errOut } = createMockRuntime(() => ({
      exitCode: 1,
      stdout: "",
      stderr: "not logged in",
    }));
    expect(await runProjectStatusCli(["183", "Todo"], rErr)).toBe(1);
    expect(errOut.join("\n")).toContain("not logged in");
  });
});

describe("project-status scope and GraphQL operations", () => {
  test("checkProjectScope detects project scope and throws on auth failure", async () => {
    const { runtime: rWith } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "Logged in\n  - Token scopes: 'project', 'repo'\n",
      stderr: "",
    }));
    expect(await checkProjectScope(rWith)).toBe(true);

    const { runtime: rWithout } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "Logged in\n  - Token scopes: 'repo'\n",
    }));
    expect(await checkProjectScope(rWithout)).toBe(false);

    const { runtime: rFail } = createMockRuntime(() => ({
      exitCode: 1,
      stdout: "",
      stderr: "",
    }));
    await expect(checkProjectScope(rFail)).rejects.toThrow(
      "gh auth status failed (1)",
    );
  });

  test("isGraphqlScopeError matches scope error markers", () => {
    expect(isGraphqlScopeError("INSUFFICIENT_SCOPES")).toBe(true);
    expect(isGraphqlScopeError("requires read:project")).toBe(true);
    expect(isGraphqlScopeError("missing project scope")).toBe(true);
    expect(isGraphqlScopeError("network timeout")).toBe(false);
  });

  test("fetchProjectStatusSnapshot fetches issue, parent, and retries on scope error", async () => {
    const { runtime, calls } = createMockRuntime((cmd, args) => {
      if (cmd === "git" && args[0] === "remote") {
        return {
          exitCode: 0,
          stdout: "https://github.com/AhmedHanye/devtools.git\n",
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "auth") {
        return {
          exitCode: 0,
          stdout: "Token scopes: 'project', 'repo'\n",
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "api") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            data: {
              repository: {
                planningStatuses: {
                  nodes: [
                    { id: "IS_1", name: "In progress" },
                    { id: "IS_2", name: "Done" },
                  ],
                },
                issue: {
                  id: "I_183",
                  number: 183,
                  state: "OPEN",
                  projectItems: {
                    nodes: [
                      { id: "PVTI_other", project: { number: 3 } },
                      { id: "PVTI_183", project: { number: 8 } },
                    ],
                  },
                  parent: {
                    id: "I_180",
                    number: 180,
                    state: "OPEN",
                    projectItems: { nodes: [] },
                  },
                },
              },
            },
          }),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const snapshot = await fetchProjectStatusSnapshot(runtime, {
      issueNumber: 183,
      withParent: true,
    });
    expect(snapshot.hasProjectScope).toBe(true);
    expect(snapshot.issue).toEqual({
      id: "I_183",
      number: 183,
      state: "OPEN",
      projectItemId: "PVTI_183",
    });
    expect(snapshot.parent).toEqual({
      id: "I_180",
      number: 180,
      state: "OPEN",
      projectItemId: null,
    });
    expect(
      calls.filter((c) => c.cmd === "gh" && c.args[0] === "api"),
    ).toHaveLength(1);

    let gqlAttempt = 0;
    const { runtime: rRetry } = createMockRuntime((cmd, args) => {
      if (cmd === "git") {
        return {
          exitCode: 0,
          stdout: "git@github.com:AhmedHanye/devtools.git\n",
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "auth") {
        return {
          exitCode: 0,
          stdout: "Token scopes: 'project', 'repo'\n",
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "api") {
        gqlAttempt += 1;
        if (gqlAttempt === 1) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "Your token has INSUFFICIENT_SCOPES",
          };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            data: {
              repository: {
                planningStatuses: { nodes: [] },
                issue: { id: "I_183", number: 183, state: "OPEN" },
              },
            },
          }),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const fallback = await fetchProjectStatusSnapshot(rRetry, {
      issueNumber: 183,
      withParent: false,
    });
    expect(fallback.hasProjectScope).toBe(false);
    expect(gqlAttempt).toBe(2);
  });

  test("fetchProjectStatusSnapshot rejects bad remotes and malformed GraphQL payloads", async () => {
    const { runtime: rBadRemote } = createMockRuntime((cmd) => {
      if (cmd === "git") {
        return { exitCode: 0, stdout: "not-a-github-url\n", stderr: "" };
      }
      return { exitCode: 0, stdout: "Token scopes: 'repo'\n", stderr: "" };
    });
    await expect(
      fetchProjectStatusSnapshot(rBadRemote, {
        issueNumber: 183,
        withParent: false,
      }),
    ).rejects.toThrow("Unable to parse GitHub owner/repo");

    const { runtime: rNoData } = createMockRuntime((cmd, args) => {
      if (cmd === "git") {
        return {
          exitCode: 0,
          stdout: "https://github.com/AhmedHanye/devtools.git\n",
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "auth") {
        return { exitCode: 0, stdout: "Token scopes: 'repo'\n", stderr: "" };
      }
      return { exitCode: 0, stdout: "{}", stderr: "" };
    });
    await expect(
      fetchProjectStatusSnapshot(rNoData, {
        issueNumber: 183,
        withParent: false,
      }),
    ).rejects.toThrow("Unexpected GraphQL response");

    const { runtime: rNonScopeFail } = createMockRuntime((cmd, args) => {
      if (cmd === "git") {
        return {
          exitCode: 0,
          stdout: "https://github.com/AhmedHanye/devtools.git\n",
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "auth") {
        return { exitCode: 0, stdout: "Token scopes: 'repo'\n", stderr: "" };
      }
      return { exitCode: 1, stdout: "", stderr: "502 Bad Gateway" };
    });
    await expect(
      fetchProjectStatusSnapshot(rNonScopeFail, {
        issueNumber: 183,
        withParent: false,
      }),
    ).rejects.toThrow("502 Bad Gateway");

    const { runtime: rNoRepo } = createMockRuntime((cmd, args) => {
      if (cmd === "git") {
        return {
          exitCode: 0,
          stdout: "https://github.com/AhmedHanye/devtools.git\n",
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "auth") {
        return { exitCode: 0, stdout: "Token scopes: 'repo'\n", stderr: "" };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({ data: {} }),
        stderr: "",
      };
    });
    await expect(
      fetchProjectStatusSnapshot(rNoRepo, {
        issueNumber: 183,
        withParent: false,
      }),
    ).rejects.toThrow("Failed to resolve repository");

    const { runtime: rNoIssue } = createMockRuntime((cmd, args) => {
      if (cmd === "git") {
        return {
          exitCode: 0,
          stdout: "https://github.com/AhmedHanye/devtools.git\n",
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "auth") {
        return { exitCode: 0, stdout: "Token scopes: 'repo'\n", stderr: "" };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({ data: { repository: { issue: null } } }),
        stderr: "",
      };
    });
    await expect(
      fetchProjectStatusSnapshot(rNoIssue, {
        issueNumber: 183,
        withParent: false,
      }),
    ).rejects.toThrow("failed to resolve canonical URL and ID");

    const { runtime: rBadIssueShape } = createMockRuntime((cmd, args) => {
      if (cmd === "git") {
        return {
          exitCode: 0,
          stdout: "https://github.com/AhmedHanye/devtools.git\n",
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "auth") {
        return { exitCode: 0, stdout: "Token scopes: 'repo'\n", stderr: "" };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          data: { repository: { issue: { id: 123 } } },
        }),
        stderr: "",
      };
    });
    await expect(
      fetchProjectStatusSnapshot(rBadIssueShape, {
        issueNumber: 183,
        withParent: false,
      }),
    ).rejects.toThrow("Unexpected GraphQL issue payload");
  });

  test("ensureProjectItemIds batches missing additions and throws when an ID is missing", async () => {
    const { runtime, calls } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: JSON.stringify({
        data: {
          add0: { item: { id: "PVTI_new_180" } },
        },
      }),
      stderr: "",
    }));

    const map = await ensureProjectItemIds(runtime, [
      { id: "I_183", number: 183, state: "OPEN", projectItemId: "PVTI_183" },
      { id: "I_180", number: 180, state: "OPEN", projectItemId: null },
    ]);
    expect(map.get(183)).toBe("PVTI_183");
    expect(map.get(180)).toBe("PVTI_new_180");
    expect(calls).toHaveLength(1);

    const { runtime: rMissing } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: JSON.stringify({ data: { add0: { item: null } } }),
      stderr: "",
    }));
    await expect(
      ensureProjectItemIds(rMissing, [
        { id: "I_180", number: 180, state: "OPEN", projectItemId: null },
      ]),
    ).rejects.toThrow("failed to resolve Project #8 item ID for #180");
  });

  test("updateProjectStatus batches native and project mutations for issue + parent, handles Done and missing scope", async () => {
    const snapshot: ProjectStatusSnapshot = {
      hasProjectScope: true,
      planningStatuses: [
        { id: "IS_PROG", name: "In progress" },
        { id: "IS_DONE", name: "Done" },
      ],
      issue: {
        id: "I_183",
        number: 183,
        state: "OPEN",
        projectItemId: "PVTI_183",
      },
      parent: {
        id: "I_180",
        number: 180,
        state: "OPEN",
        projectItemId: null,
      },
    };

    const { runtime, calls } = createMockRuntime((_cmd, args) => {
      const queryArg = args.find((a) => a.startsWith("query=")) ?? "";
      if (queryArg.includes("addProjectV2ItemById")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            data: { add0: { item: { id: "PVTI_180" } } },
          }),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: JSON.stringify({ data: {} }), stderr: "" };
    });

    const result = await updateProjectStatus(runtime, {
      issueNumber: 183,
      status: "In Progress",
      withParent: true,
      dryRun: false,
      prefetched: snapshot,
    });

    expect(result.lines).toEqual([
      "Updated #183 native status -> In progress",
      "Updated #183 -> In Progress on Project #8",
      "Updated #180 native status -> In progress",
      "Updated #180 -> In Progress on Project #8",
    ]);
    // 1 call to add parent item + 1 batched mutation for both native & project updates
    expect(calls).toHaveLength(2);

    // Done on open issue without project scope skips both native & project and makes 0 GraphQL mutations
    const { runtime: rSkip, calls: skipCalls } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    const skipRes = await updateProjectStatus(rSkip, {
      issueNumber: 183,
      status: "Done",
      withParent: false,
      dryRun: false,
      prefetched: {
        hasProjectScope: false,
        planningStatuses: [{ id: "IS_DONE", name: "Done" }],
        issue: {
          id: "I_183",
          number: 183,
          state: "OPEN",
          projectItemId: null,
        },
        parent: null,
      },
    });
    expect(skipCalls).toHaveLength(0);
    expect(skipRes.lines).toEqual([
      "Skipping Project #8 update: active gh token lacks 'project' scope.",
      'Skipping native issue status "Done" for open #183 (close via PR merge or gh issue close)',
    ]);

    // Missing planningStatus name skips native status gracefully
    const { runtime: rNoStatus } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: JSON.stringify({ data: {} }),
      stderr: "",
    }));
    const noStatusRes = await updateProjectStatus(rNoStatus, {
      issueNumber: 183,
      status: "Todo",
      withParent: false,
      dryRun: false,
      prefetched: {
        hasProjectScope: true,
        planningStatuses: [],
        issue: {
          id: "I_183",
          number: 183,
          state: "OPEN",
          projectItemId: "PVTI_183",
        },
        parent: null,
      },
    });
    expect(noStatusRes.lines).toEqual([
      'Skipping native issue status for #183: status "Todo" not found on repository',
      "Updated #183 -> Todo on Project #8",
    ]);
  });
});
