import { describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDefaultRuntime,
  formatUsage,
  parseIssueReference,
  parseLinkedBranch,
  parseTicketStartArgs,
  runTicketStart,
  type CommandResult,
  type TicketStartRuntime,
} from "./ticket-start";
import { runWorkflowCliMain } from "../workflow-runtime/workflow-runtime";

describe("formatUsage & parseIssueReference & parseTicketStartArgs", () => {
  test("formats usage with bun run ticket:start, flags, and shell-quoting note", () => {
    const usage = formatUsage();
    expect(usage).toContain(
      "Usage: bun run ticket:start <issue-number-or-url>",
    );
    expect(usage).toContain('"#183"');
    expect(usage).toContain("shells strip unquoted # as a comment");
    expect(usage).toContain("--dry-run");
    expect(usage).toContain("--no-project");
    expect(usage).toContain("--help");
  });

  test("parses bare numbers, #-prefixed numbers, and GitHub issue URLs", () => {
    expect(parseIssueReference("183")).toEqual({ number: 183, nwo: null });
    expect(parseIssueReference("#183")).toEqual({ number: 183, nwo: null });
    expect(
      parseIssueReference("https://github.com/AhmedHanye/devtools/issues/183"),
    ).toEqual({ number: 183, nwo: "ahmedhanye/devtools" });
    expect(
      parseIssueReference(
        "https://github.com/ahmedhanye/devtools/issues/42/?tab=1#issuecomment-99",
      ),
    ).toEqual({ number: 42, nwo: "ahmedhanye/devtools" });
  });

  test("rejects PR URLs, foreign hosts, zero/negative numbers, and invalid inputs", () => {
    expect(() =>
      parseIssueReference("https://github.com/ahmedhanye/devtools/pull/183"),
    ).toThrow(/Invalid issue reference/);
    expect(() =>
      parseIssueReference("https://gitlab.com/ahmedhanye/devtools/issues/183"),
    ).toThrow(/Invalid issue reference/);
    expect(() => parseIssueReference("0")).toThrow(/Invalid issue reference/);
    expect(() =>
      parseIssueReference("https://github.com/ahmedhanye/devtools/issues/0"),
    ).toThrow(/Invalid issue reference/);
    expect(() => parseIssueReference("-5")).toThrow(/Invalid issue reference/);
    expect(() => parseIssueReference("abc")).toThrow(/Invalid issue reference/);
  });

  test("parses CLI flags and positional argument, and rejects invalid invocations", () => {
    expect(parseTicketStartArgs(["--help"])).toEqual({
      issueInput: "",
      dryRun: false,
      noProject: false,
      help: true,
    });
    expect(parseTicketStartArgs(["183", "-h"])).toEqual({
      issueInput: "",
      dryRun: false,
      noProject: false,
      help: true,
    });
    expect(parseTicketStartArgs(["183", "--dry-run", "--no-project"])).toEqual({
      issueInput: "183",
      dryRun: true,
      noProject: true,
      help: false,
    });
    expect(() => parseTicketStartArgs([])).toThrow(
      /your shell treated it as a comment/,
    );
    expect(() => parseTicketStartArgs(["183", "184"])).toThrow(
      /Unexpected extra argument/,
    );
    expect(() => parseTicketStartArgs(["183", "--bogus"])).toThrow(
      /Unknown argument/,
    );
  });
});

describe("parseLinkedBranch", () => {
  test("extracts first linked branch from gh issue develop --list output", () => {
    expect(
      parseLinkedBranch(
        "183-refine-docs\thttps://github.com/ahmedhanye/devtools/tree/183-refine-docs\n",
      ),
    ).toBe("183-refine-docs");
    expect(parseLinkedBranch("\n  \n")).toBeNull();
  });
});

interface RecordedCall {
  cmd: string;
  args: readonly string[];
  cwd?: string;
}

function createMockRuntime(
  handler: (
    cmd: string,
    args: readonly string[],
    cwd?: string,
  ) => CommandResult,
  overrides: {
    existingPaths?: readonly string[];
    canonicalMap?: Record<string, string>;
    homeDir?: string;
    isStderrTty?: boolean;
  } = {},
): {
  runtime: TicketStartRuntime;
  stdout: string[];
  stderr: string[];
  calls: RecordedCall[];
  createdDirs: string[];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const calls: RecordedCall[] = [];
  const createdDirs: string[] = [];
  const existing = new Set(overrides.existingPaths ?? []);
  const canonicalMap = overrides.canonicalMap ?? {};

  const runtime: TicketStartRuntime = {
    exec: async (cmd, args, opts) => {
      calls.push({ cmd, args, cwd: opts?.cwd });
      return handler(cmd, args, opts?.cwd);
    },
    writeStdout: (msg) => stdout.push(msg),
    writeStderr: (msg) => stderr.push(msg),
    pathExists: (targetPath) => existing.has(targetPath),
    mkdir: (dirPath) => {
      createdDirs.push(dirPath);
    },
    canonicalPath: (dirPath) => canonicalMap[dirPath] ?? dirPath,
    homeDir: overrides.homeDir ?? "/home/agent",
    isStderrTty: overrides.isStderrTty,
  };

  return { runtime, stdout, stderr, calls, createdDirs };
}

interface PreflightOverrides {
  showToplevel?: string;
  commonDir?: string;
  statusShort?: string;
  headBranch?: string;
  headExitCode?: number;
  originUrl?: string;
  worktreePorcelain?: string;
  authScopes?: string;
  viewerLogin?: string;
  issue?: Record<string, unknown>;
  planningStatuses?: Array<{ id: string; name: string }>;
  developStdout?: string;
  developList?: string;
}

function makeDefaultPreflightHandler(
  overrides: PreflightOverrides = {},
): (cmd: string, args: readonly string[]) => CommandResult {
  return (cmd, args) => {
    if (cmd === "git") {
      if (args[0] === "rev-parse" && args.includes("--show-toplevel")) {
        return {
          exitCode: 0,
          stdout: `${overrides.showToplevel ?? "/repo"}\n`,
          stderr: "",
        };
      }
      if (args[0] === "rev-parse" && args.includes("--git-common-dir")) {
        return {
          exitCode: 0,
          stdout: `${overrides.commonDir ?? "/repo/.git"}\n`,
          stderr: "",
        };
      }
      if (args[0] === "status" && args.includes("--short")) {
        return {
          exitCode: 0,
          stdout: overrides.statusShort ?? "",
          stderr: "",
        };
      }
      if (args[0] === "symbolic-ref") {
        return {
          exitCode: overrides.headExitCode ?? 0,
          stdout: `${overrides.headBranch ?? "main"}\n`,
          stderr: "",
        };
      }
      if (args[0] === "remote" && args[1] === "get-url") {
        return {
          exitCode: 0,
          stdout: `${overrides.originUrl ?? "https://github.com/AhmedHanye/devtools.git"}\n`,
          stderr: "",
        };
      }
      if (args[0] === "worktree" && args[1] === "list") {
        return {
          exitCode: 0,
          stdout:
            overrides.worktreePorcelain ??
            "worktree /repo\nHEAD abc123\nbranch refs/heads/main\n",
          stderr: "",
        };
      }
    }
    if (cmd === "gh") {
      if (args[0] === "auth" && args[1] === "status") {
        return {
          exitCode: 0,
          stdout: overrides.authScopes ?? "Token scopes: 'project', 'repo'\n",
          stderr: "",
        };
      }
      if (args[0] === "api" && args[1] === "graphql") {
        const queryArg = args.find((a) => a.startsWith("query=")) ?? "";
        if (queryArg.includes("mutation(")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ data: {} }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            data: {
              viewer: { login: overrides.viewerLogin ?? "ahmedhanye" },
              repository: {
                planningStatuses: {
                  nodes: overrides.planningStatuses ?? [
                    { id: "IS_PROG", name: "In progress" },
                  ],
                },
                issue: overrides.issue ?? {
                  id: "I_183",
                  number: 183,
                  title: "Refine tooling",
                  state: "OPEN",
                  url: "https://github.com/AhmedHanye/devtools/issues/183",
                  labels: {
                    nodes: [{ name: "type:infra" }, { name: "area:tooling" }],
                  },
                  assignees: { nodes: [] },
                  linkedBranches: { nodes: [] },
                  blockedBy: { nodes: [] },
                  subIssues: { nodes: [] },
                  projectItems: {
                    nodes: [{ id: "PVTI_183", project: { number: 8 } }],
                  },
                  parent: null,
                },
              },
            },
          }),
          stderr: "",
        };
      }
      if (args[0] === "issue" && args[1] === "develop") {
        if (args.includes("--list")) {
          return {
            exitCode: 0,
            stdout: overrides.developList ?? "",
            stderr: "",
          };
        }
        if (args.includes("--base")) {
          return {
            exitCode: 0,
            stdout: overrides.developStdout ?? "",
            stderr: "",
          };
        }
      }
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
}

describe("runTicketStart preflight guards", () => {
  test("handles --help and invalid CLI arguments", async () => {
    const { runtime: rHelp, stdout: outHelp } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(await runTicketStart(["--help"], rHelp)).toBe(0);
    expect(outHelp.join("\n")).toContain("Usage: bun run ticket:start");

    const { runtime: rBad, stderr: errBad } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(await runTicketStart([], rBad)).toBe(2);
    expect(errBad.join("\n")).toContain("Missing issue");

    expect(
      await runTicketStart(
        ["https://github.com/ahmedhanye/devtools/pull/183"],
        rBad,
      ),
    ).toBe(2);
    expect(errBad.join("\n")).toContain("Invalid issue reference");
  });

  test("refuses when run from a linked worktree", async () => {
    const { runtime, stderr } = createMockRuntime(
      makeDefaultPreflightHandler({
        showToplevel: "/home/agent/worktrees/devtools/183-topic",
        commonDir: "/home/agent/workspace/devtools/.git",
      }),
    );
    expect(await runTicketStart(["183"], runtime)).toBe(1);
    expect(stderr.join("\n")).toContain("/home/agent/workspace/devtools");
    expect(stderr.join("\n")).toContain("primary clone");
  });

  test("refuses dirty primary clone, non-main branch, and detached HEAD", async () => {
    const { runtime: rDirty, stderr: errDirty } = createMockRuntime(
      makeDefaultPreflightHandler({ statusShort: " M package.json\n" }),
    );
    expect(await runTicketStart(["183"], rDirty)).toBe(1);
    expect(errDirty.join("\n")).toContain("uncommitted changes");

    const { runtime: rBranch, stderr: errBranch } = createMockRuntime(
      makeDefaultPreflightHandler({ headBranch: "feat/other" }),
    );
    expect(await runTicketStart(["183"], rBranch)).toBe(1);
    expect(errBranch.join("\n")).toContain("feat/other");

    const { runtime: rDetached, stderr: errDetached } = createMockRuntime(
      makeDefaultPreflightHandler({ headBranch: "", headExitCode: 1 }),
    );
    expect(await runTicketStart(["183"], rDetached)).toBe(1);
    expect(errDetached.join("\n")).toContain("detached HEAD");
  });

  test("refuses URL repository mismatch, bad remote, closed issues, and open blockers", async () => {
    const { runtime: rRepo, stderr: errRepo } = createMockRuntime(
      makeDefaultPreflightHandler({
        originUrl: "https://github.com/AhmedHanye/devtools.git",
      }),
    );
    expect(
      await runTicketStart(["https://github.com/other/repo/issues/183"], rRepo),
    ).toBe(1);
    expect(errRepo.join("\n")).toContain("does not match origin repository");

    const { runtime: rBadOrigin, stderr: errBadOrigin } = createMockRuntime(
      makeDefaultPreflightHandler({ originUrl: "local-path-only" }),
    );
    expect(await runTicketStart(["183"], rBadOrigin)).toBe(1);
    expect(errBadOrigin.join("\n")).toContain("unable to parse GitHub");

    const { runtime: rClosed, stderr: errClosed } = createMockRuntime(
      makeDefaultPreflightHandler({
        issue: {
          id: "I_183",
          number: 183,
          title: "Done task",
          state: "CLOSED",
          url: "https://github.com/AhmedHanye/devtools/issues/183",
          labels: { nodes: [] },
          assignees: { nodes: [] },
          linkedBranches: { nodes: [] },
          blockedBy: { nodes: [] },
          subIssues: { nodes: [] },
          projectItems: { nodes: [] },
          parent: null,
        },
      }),
    );
    expect(await runTicketStart(["183"], rClosed)).toBe(1);
    expect(errClosed.join("\n")).toContain("CLOSED");

    const { runtime: rBlocked, stderr: errBlocked } = createMockRuntime(
      makeDefaultPreflightHandler({
        issue: {
          id: "I_183",
          number: 183,
          title: "Blocked task",
          state: "OPEN",
          url: "https://github.com/AhmedHanye/devtools/issues/183",
          labels: { nodes: [] },
          assignees: { nodes: [] },
          linkedBranches: { nodes: [] },
          blockedBy: {
            nodes: [
              { number: 179, title: "Done prereq", state: "CLOSED" },
              { number: 180, title: "Prerequisite", state: "OPEN" },
            ],
          },
          subIssues: { nodes: [] },
          projectItems: { nodes: [] },
          parent: null,
        },
      }),
    );
    expect(await runTicketStart(["183"], rBlocked)).toBe(1);
    expect(errBlocked.join("\n")).toContain("#180 Prerequisite");
  });
});

describe("runTicketStart dry-run and Spec visibility", () => {
  test("previews new branch, worktree, cache-first install, and project lines without network fetch or auth", async () => {
    const { runtime, stdout, calls, createdDirs } = createMockRuntime(
      makeDefaultPreflightHandler(),
    );

    expect(await runTicketStart(["183", "--dry-run"], runtime)).toBe(0);
    const out = stdout.join("\n");
    expect(out).toContain("[dry-run] Issue: #183 Refine tooling");
    expect(out).toContain("Labels: type:infra, area:tooling");
    expect(out).toContain("git pull --ff-only origin main");
    expect(out).toContain("gh issue develop 183 --base main");
    expect(out).toContain("/home/agent/worktrees/repo/<linked-branch>");
    expect(out).toContain("bun install --frozen-lockfile --prefer-offline");
    expect(out).toContain('Would set #183 to "In Progress" on Project #8');
    expect(createdDirs).toEqual([]);
    expect(calls.some((c) => c.cmd === "git" && c.args[0] === "fetch")).toBe(
      false,
    );
    expect(calls.some((c) => c.cmd === "git" && c.args[0] === "pull")).toBe(
      false,
    );
    expect(calls.some((c) => c.cmd === "gh" && c.args[0] === "auth")).toBe(
      false,
    );
    expect(calls.some((c) => c.cmd === "gh" && c.args[1] === "edit")).toBe(
      false,
    );
    expect(calls.some((c) => c.cmd === "bun")).toBe(false);
  });

  test("previews reused worktree with conditional bun install and --no-project", async () => {
    const wtPath = "/home/agent/worktrees/repo/183-refine-tooling";
    const baseHandler = makeDefaultPreflightHandler({
      issue: {
        id: "I_183",
        number: 183,
        title: "Refine tooling",
        state: "OPEN",
        url: "https://github.com/AhmedHanye/devtools/issues/183",
        labels: { nodes: [{ name: "type:infra" }] },
        assignees: { nodes: [] },
        linkedBranches: {
          nodes: [{ ref: { name: "183-refine-tooling" } }],
        },
        blockedBy: { nodes: [] },
        subIssues: { nodes: [] },
        projectItems: { nodes: [] },
        parent: null,
      },
      worktreePorcelain: `worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree ${wtPath}\nHEAD def\nbranch refs/heads/183-refine-tooling\n`,
    });

    const { runtime: rWithNm, stdout: outWithNm } = createMockRuntime(
      baseHandler,
      { existingPaths: [`${wtPath}/node_modules`] },
    );
    expect(
      await runTicketStart(["183", "--dry-run", "--no-project"], rWithNm),
    ).toBe(0);
    expect(outWithNm.join("\n")).toContain(`reuse worktree ${wtPath}`);
    expect(outWithNm.join("\n")).toContain("skip bun install");
    expect(outWithNm.join("\n")).toContain("skipped (--no-project)");

    const { runtime: rNoNm, stdout: outNoNm } = createMockRuntime(baseHandler);
    expect(
      await runTicketStart(["183", "--dry-run", "--no-project"], rNoNm),
    ).toBe(0);
    expect(outNoNm.join("\n")).toContain(
      "run bun install --frozen-lockfile --prefer-offline (node_modules missing)",
    );
  });

  test("reports open sub-issue count when starting a type:spec issue", async () => {
    const { runtime, stdout } = createMockRuntime(
      makeDefaultPreflightHandler({
        issue: {
          id: "I_138",
          number: 138,
          title: "Standalone binary",
          state: "OPEN",
          url: "https://github.com/AhmedHanye/devtools/issues/138",
          labels: { nodes: [{ name: "type:spec" }, { name: "area:cli" }] },
          assignees: { nodes: [] },
          linkedBranches: { nodes: [] },
          blockedBy: { nodes: [] },
          subIssues: {
            nodes: [
              { number: 140, state: "OPEN" },
              { number: 141, state: "CLOSED" },
              { number: 142, state: "OPEN" },
            ],
          },
          projectItems: { nodes: [] },
          parent: null,
        },
      }),
    );

    expect(
      await runTicketStart(["138", "--dry-run", "--no-project"], runtime),
    ).toBe(0);
    expect(stdout.join("\n")).toContain("Open sub-issues: 2");
  });
});

describe("runTicketStart execution, reuse, TTY progress, and partial failure", () => {
  test("fast-forwards main before mutating GitHub and aborts if pull fails", async () => {
    const { runtime, stderr, calls } = createMockRuntime((cmd, args) => {
      if (cmd === "git" && args[0] === "pull") {
        return {
          exitCode: 1,
          stdout: "",
          stderr: "not possible to fast-forward",
        };
      }
      return makeDefaultPreflightHandler()(cmd, args);
    });

    expect(await runTicketStart(["183"], runtime)).toBe(1);
    expect(stderr.join("\n")).toContain("not possible to fast-forward");
    expect(calls.some((c) => c.cmd === "gh" && c.args[1] === "edit")).toBe(
      false,
    );
    expect(
      calls.some(
        (c) =>
          c.cmd === "gh" &&
          c.args[1] === "develop" &&
          c.args.includes("--base"),
      ),
    ).toBe(false);
    expect(
      calls.some(
        (c) =>
          c.cmd === "gh" &&
          c.args[1] === "graphql" &&
          c.args.some((a) => a.includes("mutation(")),
      ),
    ).toBe(false);
  });

  test("creates new worktree from develop URL stdout, installs frozen offline deps, updates project, and prints TTY progress", async () => {
    const { runtime, stdout, stderr, calls, createdDirs } = createMockRuntime(
      makeDefaultPreflightHandler({
        developStdout:
          "https://github.com/AhmedHanye/devtools/tree/183-refine-tooling\n",
        issue: {
          id: "I_183",
          number: 183,
          title: "Refine tooling",
          state: "OPEN",
          url: "https://github.com/AhmedHanye/devtools/issues/183",
          labels: { nodes: [{ name: "type:infra" }, { name: "area:tooling" }] },
          assignees: { nodes: [] },
          linkedBranches: { nodes: [] },
          blockedBy: { nodes: [] },
          subIssues: { nodes: [] },
          projectItems: {
            nodes: [{ id: "PVTI_183", project: { number: 8 } }],
          },
          parent: {
            id: "I_180",
            number: 180,
            state: "OPEN",
            projectItems: {
              nodes: [{ id: "PVTI_180", project: { number: 8 } }],
            },
          },
        },
      }),
      { isStderrTty: true },
    );

    expect(
      await runTicketStart(
        ["https://github.com/ahmedhanye/devtools/issues/183"],
        runtime,
      ),
    ).toBe(0);

    // Progress printed to stderr only when TTY
    expect(stderr.join("\n")).toContain("Checking repository and issue #183");
    expect(stderr.join("\n")).toContain("Syncing main and resolving branch");
    expect(stderr.join("\n")).toContain(
      "Preparing worktree, dependencies, and Project #8",
    );

    // Did not call redundant develop --list when URL came from stdout
    expect(
      calls.some(
        (c) =>
          c.cmd === "gh" &&
          c.args[1] === "develop" &&
          c.args.includes("--list"),
      ),
    ).toBe(false);

    // Single-branch fetch
    expect(
      calls.some(
        (c) =>
          c.cmd === "git" &&
          c.args[0] === "fetch" &&
          c.args[1] === "origin" &&
          c.args[2] === "183-refine-tooling",
      ),
    ).toBe(true);

    expect(createdDirs).toContain("/home/agent/worktrees/repo");
    const wtAdd = calls.find(
      (c) => c.cmd === "git" && c.args[0] === "worktree" && c.args[1] === "add",
    );
    expect(wtAdd?.args).toEqual([
      "worktree",
      "add",
      "/home/agent/worktrees/repo/183-refine-tooling",
      "183-refine-tooling",
    ]);

    const bunInstall = calls.find(
      (c) => c.cmd === "bun" && c.args[0] === "install",
    );
    expect(bunInstall?.args).toEqual([
      "install",
      "--frozen-lockfile",
      "--prefer-offline",
    ]);
    expect(bunInstall?.cwd).toBe(
      "/home/agent/worktrees/repo/183-refine-tooling",
    );

    const out = stdout.join("\n");
    expect(out).toContain("Issue: #183 Refine tooling");
    expect(out).toContain("Branch: 183-refine-tooling");
    expect(out).toContain(
      "Worktree: /home/agent/worktrees/repo/183-refine-tooling (created, dependencies installed)",
    );
    expect(out).toContain("Project: Updated #183 native status -> In progress");
    expect(out).toContain("Updated #183 -> In Progress on Project #8");
    expect(out).toContain(
      "Next: cd /home/agent/worktrees/repo/183-refine-tooling",
    );
  });

  test("falls back to develop --list when develop stdout has no URL, skips self-assign when already assigned, and omits TTY progress when non-TTY", async () => {
    const { runtime, stderr, calls } = createMockRuntime(
      makeDefaultPreflightHandler({
        viewerLogin: "ahmedhanye",
        issue: {
          id: "I_183",
          number: 183,
          title: "Refine tooling",
          state: "OPEN",
          url: "https://github.com/AhmedHanye/devtools/issues/183",
          labels: { nodes: [] },
          assignees: { nodes: [{ login: "AhmedHanye" }] },
          linkedBranches: { nodes: [] },
          blockedBy: { nodes: [] },
          subIssues: { nodes: [] },
          projectItems: { nodes: [] },
          parent: null,
        },
        developStdout: "",
        developList:
          "183-refine-tooling\thttps://github.com/AhmedHanye/devtools/tree/183-refine-tooling\n",
      }),
      { isStderrTty: false },
    );

    expect(await runTicketStart(["183", "--no-project"], runtime)).toBe(0);
    expect(stderr).toEqual([]);
    expect(calls.some((c) => c.cmd === "gh" && c.args[1] === "edit")).toBe(
      false,
    );
    expect(
      calls.some(
        (c) =>
          c.cmd === "gh" &&
          c.args[1] === "develop" &&
          c.args.includes("--list"),
      ),
    ).toBe(true);
  });

  test("retries preflight without projectItems when GraphQL reports INSUFFICIENT_SCOPES", async () => {
    let gqlCalls = 0;
    const queries: string[] = [];
    const { runtime, stdout } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          gqlCalls += 1;
          const queryIdx = args.findIndex((a) => a.startsWith("query="));
          if (queryIdx !== -1) {
            queries.push(args[queryIdx] ?? "");
          }
          if (gqlCalls === 1) {
            return {
              exitCode: 1,
              stdout: "",
              stderr: "Your token has INSUFFICIENT_SCOPES for read:project",
            };
          }
        }
        return makeDefaultPreflightHandler({
          issue: {
            id: "I_183",
            number: 183,
            title: "Refine tooling",
            state: "OPEN",
            url: "https://github.com/AhmedHanye/devtools/issues/183",
            labels: { nodes: [] },
            assignees: { nodes: [] },
            linkedBranches: {
              nodes: [{ ref: { name: "183-refine-tooling" } }],
            },
            blockedBy: { nodes: [] },
            subIssues: { nodes: [] },
            parent: null,
          },
          worktreePorcelain:
            "worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /home/agent/worktrees/repo/183-refine-tooling\nHEAD def\nbranch refs/heads/183-refine-tooling\n",
        })(cmd, args);
      },
      {
        existingPaths: [
          "/home/agent/worktrees/repo/183-refine-tooling/node_modules",
        ],
      },
    );

    expect(await runTicketStart(["183"], runtime)).toBe(0);
    expect(gqlCalls).toBe(3);
    expect(queries[1]).toContain("parent {");
    expect(queries[1]).not.toContain("projectItems");
    expect(stdout.join("\n")).toContain("lacks 'project' scope");
  });

  test("paginates blockedBy and subIssues beyond the first GraphQL page", async () => {
    const baseHandler = makeDefaultPreflightHandler({
      issue: {
        id: "I_200",
        number: 200,
        title: "Spec with many blockers and sub-issues",
        state: "OPEN",
        url: "https://github.com/AhmedHanye/devtools/issues/200",
        labels: { nodes: [{ name: "type:spec" }] },
        assignees: { nodes: [] },
        linkedBranches: { nodes: [] },
        blockedBy: {
          pageInfo: { hasNextPage: true, endCursor: "b_cursor_1" },
          nodes: [{ number: 10, title: "Closed blocker", state: "CLOSED" }],
        },
        subIssues: {
          pageInfo: { hasNextPage: true, endCursor: "s_cursor_1" },
          nodes: [{ number: 201, state: "OPEN" }],
        },
        parent: null,
      },
    });

    const { runtime, stdout, stderr } = createMockRuntime((cmd, args) => {
      if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
        const queryArg = args.find((a) => a.startsWith("query=")) ?? "";
        if (queryArg.includes("blockedBy(first: 20, after: $after)")) {
          expect(args).toContain("owner=ahmedhanye");
          expect(args).toContain("name=devtools");
          expect(args).toContain("number=200");
          expect(args).toContain("after=b_cursor_1");
          expect(queryArg).toContain("pageInfo { hasNextPage endCursor }");
          expect(queryArg).toContain("nodes { number title state }");
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  issue: {
                    blockedBy: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: [
                        {
                          number: 11,
                          title: "Open page-2 blocker",
                          state: "OPEN",
                        },
                      ],
                    },
                  },
                },
              },
            }),
            stderr: "",
          };
        }
        if (queryArg.includes("subIssues(first: 50, after: $after)")) {
          expect(args).toContain("owner=ahmedhanye");
          expect(args).toContain("name=devtools");
          expect(args).toContain("number=200");
          expect(args).toContain("after=s_cursor_1");
          expect(queryArg).toContain("pageInfo { hasNextPage endCursor }");
          expect(queryArg).toContain("nodes { number state }");
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  issue: {
                    subIssues: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: [
                        { number: 202, state: "OPEN" },
                        { number: 203, state: "CLOSED" },
                      ],
                    },
                  },
                },
              },
            }),
            stderr: "",
          };
        }
      }
      return baseHandler(cmd, args);
    });

    const exitCode = await runTicketStart(["200", "--dry-run"], runtime);
    expect(exitCode).toBe(1);
    expect(stderr.join("\n")).toContain("#11 Open page-2 blocker");
    expect(stdout.join("\n")).toBe("");
  });

  test("paginates subIssues beyond the first GraphQL page for type:spec", async () => {
    const baseHandler = makeDefaultPreflightHandler({
      issue: {
        id: "I_204",
        number: 204,
        title: "Spec with many sub-issues",
        state: "OPEN",
        url: "https://github.com/AhmedHanye/devtools/issues/204",
        labels: { nodes: [{ name: "type:spec" }] },
        assignees: { nodes: [] },
        linkedBranches: { nodes: [] },
        blockedBy: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [],
        },
        subIssues: {
          pageInfo: { hasNextPage: true, endCursor: "s_cursor_1" },
          nodes: [{ number: 205, state: "OPEN" }],
        },
        parent: null,
      },
    });

    const seenCursors: string[] = [];
    const { runtime, stdout } = createMockRuntime((cmd, args) => {
      if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
        const queryArg = args.find((a) => a.startsWith("query=")) ?? "";
        if (queryArg.includes("subIssues(first: 50, after: $after)")) {
          expect(args).toContain("owner=ahmedhanye");
          expect(args).toContain("name=devtools");
          expect(args).toContain("number=204");
          const afterArg = args.find((a) => a.startsWith("after=")) ?? "";
          seenCursors.push(afterArg);
          if (afterArg === "after=s_cursor_1") {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                data: {
                  repository: {
                    issue: {
                      subIssues: {
                        pageInfo: {
                          hasNextPage: true,
                          endCursor: "s_cursor_2",
                        },
                        nodes: [
                          { number: 206, state: "OPEN" },
                          { number: 207, state: "CLOSED" },
                        ],
                      },
                    },
                  },
                },
              }),
              stderr: "",
            };
          }
          if (afterArg === "after=s_cursor_2") {
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                data: {
                  repository: {
                    issue: {
                      subIssues: {
                        pageInfo: { hasNextPage: false, endCursor: null },
                        nodes: [{ number: 208, state: "OPEN" }],
                      },
                    },
                  },
                },
              }),
              stderr: "",
            };
          }
        }
      }
      return baseHandler(cmd, args);
    });

    const exitCode = await runTicketStart(["204", "--dry-run"], runtime);
    expect(exitCode).toBe(0);
    expect(seenCursors).toEqual(["after=s_cursor_1", "after=s_cursor_2"]);
    expect(stdout.join("\n")).toContain("Open sub-issues: 3");
  });

  test("skips subIssues pagination for non-type:spec issues even when hasNextPage is true", async () => {
    const baseHandler = makeDefaultPreflightHandler({
      issue: {
        id: "I_209",
        number: 209,
        title: "Feature issue with paginated subIssues",
        state: "OPEN",
        url: "https://github.com/AhmedHanye/devtools/issues/209",
        labels: { nodes: [{ name: "type:feat" }] },
        assignees: { nodes: [] },
        linkedBranches: { nodes: [] },
        blockedBy: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [],
        },
        subIssues: {
          pageInfo: { hasNextPage: true, endCursor: "s_cursor_1" },
          nodes: [{ number: 210, state: "OPEN" }],
        },
        parent: null,
      },
    });

    const { runtime, stdout, calls } = createMockRuntime(baseHandler);

    const exitCode = await runTicketStart(["209", "--dry-run"], runtime);
    expect(exitCode).toBe(0);
    expect(stdout.join("\n")).not.toContain("Open sub-issues:");
    const subIssuePageCalls = calls.filter(
      (c) =>
        c.cmd === "gh" &&
        c.args[0] === "api" &&
        c.args[1] === "graphql" &&
        c.args.some((a) => a.includes("subIssues(first: 50, after: $after)")),
    );
    expect(subIssuePageCalls).toHaveLength(0);
  });

  test("refuses when target worktree path already exists outside git worktree list", async () => {
    const targetWt = "/home/agent/worktrees/repo/183-refine-tooling";
    const { runtime, stderr, calls } = createMockRuntime(
      makeDefaultPreflightHandler({
        issue: {
          id: "I_183",
          number: 183,
          title: "Refine tooling",
          state: "OPEN",
          url: "https://github.com/AhmedHanye/devtools/issues/183",
          labels: { nodes: [] },
          assignees: { nodes: [] },
          linkedBranches: {
            nodes: [{ ref: { name: "183-refine-tooling" } }],
          },
          blockedBy: { nodes: [] },
          subIssues: { nodes: [] },
          projectItems: { nodes: [] },
          parent: null,
        },
      }),
      { existingPaths: [targetWt] },
    );

    expect(await runTicketStart(["183"], runtime)).toBe(1);
    expect(stderr.join("\n")).toContain("Target path already exists");
    expect(calls.some((c) => c.cmd === "git" && c.args[1] === "add")).toBe(
      false,
    );
  });

  test("reuses existing worktree with conditional bun install and supports --no-project", async () => {
    const wtPath = "/home/agent/worktrees/repo/183-refine-tooling";
    const baseHandler = makeDefaultPreflightHandler({
      issue: {
        id: "I_183",
        number: 183,
        title: "Refine tooling",
        state: "OPEN",
        url: "https://github.com/AhmedHanye/devtools/issues/183",
        labels: { nodes: [] },
        assignees: { nodes: [] },
        linkedBranches: {
          nodes: [{ ref: { name: "183-refine-tooling" } }],
        },
        blockedBy: { nodes: [] },
        subIssues: { nodes: [] },
        projectItems: { nodes: [] },
        parent: null,
      },
      worktreePorcelain: `worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree ${wtPath}\nHEAD def\nbranch refs/heads/183-refine-tooling\n`,
    });

    const {
      runtime: rWithNm,
      stdout: outWithNm,
      calls: callsWithNm,
    } = createMockRuntime(baseHandler, {
      existingPaths: [`${wtPath}/node_modules`],
    });
    expect(await runTicketStart(["183", "--no-project"], rWithNm)).toBe(0);
    expect(callsWithNm.some((c) => c.cmd === "bun")).toBe(false);
    expect(outWithNm.join("\n")).toContain("reused, dependencies present");
    expect(outWithNm.join("\n")).toContain("Project: skipped (--no-project)");

    const {
      runtime: rNoNm,
      stdout: outNoNm,
      calls: callsNoNm,
    } = createMockRuntime(baseHandler);
    expect(await runTicketStart(["183", "--no-project"], rNoNm)).toBe(0);
    const bunCall = callsNoNm.find((c) => c.cmd === "bun");
    expect(bunCall?.cwd).toBe(wtPath);
    expect(outNoNm.join("\n")).toContain("reused, dependencies installed");
  });

  test("prints ready worktree summary and exits 1 when project update fails, and handles empty branch or bad JSON", async () => {
    const wtPath = "/home/agent/worktrees/repo/183-refine-tooling";
    const {
      runtime: rProjFail,
      stdout: outProjFail,
      stderr: errProjFail,
    } = createMockRuntime(
      (cmd, args) => {
        if (
          cmd === "gh" &&
          args[0] === "api" &&
          args[1] === "graphql" &&
          args.some((a) => a.includes("mutation("))
        ) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "resource not found, please check the URL",
          };
        }
        return makeDefaultPreflightHandler({
          issue: {
            id: "I_183",
            number: 183,
            title: "Refine tooling",
            state: "OPEN",
            url: "https://github.com/AhmedHanye/devtools/issues/183",
            labels: { nodes: [] },
            assignees: { nodes: [] },
            linkedBranches: {
              nodes: [{ ref: { name: "183-refine-tooling" } }],
            },
            blockedBy: { nodes: [] },
            subIssues: { nodes: [] },
            projectItems: {
              nodes: [{ id: "PVTI_183", project: { number: 8 } }],
            },
            parent: null,
          },
          worktreePorcelain: `worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree ${wtPath}\nHEAD def\nbranch refs/heads/183-refine-tooling\n`,
        })(cmd, args);
      },
      { existingPaths: [`${wtPath}/node_modules`] },
    );

    expect(await runTicketStart(["183"], rProjFail)).toBe(1);
    expect(outProjFail.join("\n")).toContain(`Next: cd ${wtPath}`);
    expect(errProjFail.join("\n")).toContain("resource not found");
    expect(errProjFail.join("\n")).toContain("worktree is ready");

    const { runtime: rEmptyBranch, stderr: errEmptyBranch } = createMockRuntime(
      makeDefaultPreflightHandler({ developStdout: "", developList: "" }),
    );
    expect(await runTicketStart(["183"], rEmptyBranch)).toBe(1);
    expect(errEmptyBranch.join("\n")).toContain(
      "Failed to resolve linked branch",
    );

    const { runtime: rBadJson, stderr: errBadJson } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          return { exitCode: 0, stdout: '{"unexpected":true}', stderr: "" };
        }
        return makeDefaultPreflightHandler()(cmd, args);
      },
    );
    expect(await runTicketStart(["183"], rBadJson)).toBe(1);
    expect(errBadJson.join("\n")).toContain("Unexpected GraphQL response");

    const { runtime: rMissingIssue, stderr: errMissingIssue } =
      createMockRuntime((cmd, args) => {
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ data: { repository: { issue: null } } }),
            stderr: "",
          };
        }
        return makeDefaultPreflightHandler()(cmd, args);
      });
    expect(await runTicketStart(["183"], rMissingIssue)).toBe(1);
    expect(errMissingIssue.join("\n")).toContain("was not found");

    const { runtime: rBadIssueShape, stderr: errBadIssueShape } =
      createMockRuntime((cmd, args) => {
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: { repository: { issue: { id: 123 } } },
            }),
            stderr: "",
          };
        }
        return makeDefaultPreflightHandler()(cmd, args);
      });
    expect(await runTicketStart(["183"], rBadIssueShape)).toBe(1);
    expect(errBadIssueShape.join("\n")).toContain(
      "Unexpected GraphQL issue shape",
    );

    const { runtime: rGqlFail, stderr: errGqlFail } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          return { exitCode: 1, stdout: "", stderr: "502 Bad Gateway" };
        }
        return makeDefaultPreflightHandler()(cmd, args);
      },
    );
    expect(await runTicketStart(["183"], rGqlFail)).toBe(1);
    expect(errGqlFail.join("\n")).toContain("502 Bad Gateway");

    const { runtime: rAssignFail, stderr: errAssignFail } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "issue" && args[1] === "edit") {
          return { exitCode: 1, stdout: "", stderr: "assign forbidden" };
        }
        return makeDefaultPreflightHandler({
          issue: {
            id: "I_183",
            number: 183,
            title: "Refine tooling",
            state: "OPEN",
            url: "https://github.com/AhmedHanye/devtools/issues/183",
            labels: { nodes: [] },
            assignees: { nodes: [] },
            linkedBranches: {
              nodes: [{ ref: { name: "183-refine-tooling" } }],
            },
            blockedBy: { nodes: [] },
            subIssues: { nodes: [] },
            projectItems: { nodes: [] },
            parent: { id: 123 },
          },
          worktreePorcelain: `worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree ${wtPath}\nHEAD def\nbranch refs/heads/183-refine-tooling\n`,
        })(cmd, args);
      },
      { existingPaths: [`${wtPath}/node_modules`] },
    );
    expect(await runTicketStart(["183", "--no-project"], rAssignFail)).toBe(1);
    expect(errAssignFail.join("\n")).toContain("assign forbidden");
  });
});

describe("createDefaultRuntime & runTicketStartMain", () => {
  test("executes commands, fs helpers, canonicalPath, TTY seam, and stream writers in an isolated temp dir", async () => {
    const tempDir = realpathSync(
      mkdtempSync(join(tmpdir(), "ticket-start-test-")),
    );
    const stdoutSpy = spyOn(process.stdout, "write").mockImplementation(
      () => true,
    );
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation(
      () => true,
    );
    try {
      const runtime = createDefaultRuntime();
      expect(runtime.isStderrTty).toBe(process.stderr.isTTY);
      expect(createDefaultRuntime({}, { isStderrTty: true }).isStderrTty).toBe(
        true,
      );

      const okRes = await runtime.exec("git", ["--version"], { cwd: tempDir });
      expect(okRes.exitCode).toBe(0);
      expect(okRes.stdout).toContain("git version");

      const nestedDir = join(tempDir, "nested", "dir");
      expect(runtime.pathExists(nestedDir)).toBe(false);
      runtime.mkdir(nestedDir);
      expect(runtime.pathExists(nestedDir)).toBe(true);
      expect(runtime.canonicalPath(nestedDir)).toBe(realpathSync(nestedDir));
      expect(runtime.canonicalPath(join(tempDir, "missing-path"))).toBe(
        join(tempDir, "missing-path"),
      );

      runtime.writeStdout("ok-line");
      runtime.writeStderr("err-line");
      expect(stdoutSpy).toHaveBeenCalledWith("ok-line\n");
      expect(stderrSpy).toHaveBeenCalledWith("err-line\n");

      const customHomeRuntime = createDefaultRuntime({ HOME: "/custom/home" });
      expect(customHomeRuntime.homeDir).toBe("/custom/home");
      const noHomeRuntime = createDefaultRuntime({});
      expect(noHomeRuntime.homeDir).toBe("");

      expect(
        await runWorkflowCliMain(false, runTicketStart, () => runtime),
      ).toBeUndefined();
      expect(
        await runWorkflowCliMain(
          true,
          runTicketStart,
          () => ({ ...runtime, writeStdout: () => {} }),
          ["--help"],
        ),
      ).toBe(0);
      process.exitCode = 0;
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
