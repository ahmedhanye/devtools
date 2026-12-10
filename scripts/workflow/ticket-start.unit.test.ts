import { describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDefaultRuntime,
  formatUsage,
  parseIssueReference,
  parseLinkedBranch,
  parseNdjsonRecords,
  parseTicketStartArgs,
  runTicketStart,
  type CommandResult,
  type TicketStartRuntime,
} from "./ticket-start";
import { runWorkflowCliMain } from "./workflow-runtime";

describe("formatUsage & parseIssueReference & parseTicketStartArgs", () => {
  test("formats usage with bun run ticket:start and flags", () => {
    const usage = formatUsage();
    expect(usage).toContain(
      "Usage: bun run ticket:start <issue-number-or-url>",
    );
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
    expect(() => parseTicketStartArgs([])).toThrow(/Missing issue/);
    expect(() => parseTicketStartArgs(["183", "184"])).toThrow(
      /Unexpected extra argument/,
    );
    expect(() => parseTicketStartArgs(["183", "--bogus"])).toThrow(
      /Unknown argument/,
    );
  });
});

describe("parseNdjsonRecords & parseLinkedBranch", () => {
  test("parses NDJSON lines and skips blank or non-matching entries", () => {
    const isItem = (v: unknown): v is { number: number; state: string } =>
      typeof v === "object" &&
      v !== null &&
      typeof (v as { number?: unknown }).number === "number" &&
      typeof (v as { state?: unknown }).state === "string";

    const parsed = parseNdjsonRecords(
      '\n{"number":12,"state":"open"}\n{"bad":true}\n{"number":15,"state":"closed"}\n',
      isItem,
    );
    expect(parsed).toEqual([
      { number: 12, state: "open" },
      { number: 15, state: "closed" },
    ]);
    expect(parseNdjsonRecords("", isItem)).toEqual([]);
  });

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
  };

  return { runtime, stdout, stderr, calls, createdDirs };
}

function makeDefaultPreflightHandler(
  overrides: {
    showToplevel?: string;
    commonDir?: string;
    statusShort?: string;
    headBranch?: string;
    headExitCode?: number;
    originUrl?: string;
    issueJson?: Record<string, unknown>;
    blockersNdjson?: string;
    subsNdjson?: string;
    developList?: string;
    worktreePorcelain?: string;
  } = {},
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
      if (args[0] === "issue" && args[1] === "view") {
        return {
          exitCode: 0,
          stdout: JSON.stringify(
            overrides.issueJson ?? {
              number: 183,
              title: "Refine tooling",
              state: "OPEN",
              url: "https://github.com/AhmedHanye/devtools/issues/183",
              labels: [{ name: "type:infra" }, { name: "area:tooling" }],
              assignees: [],
            },
          ),
          stderr: "",
        };
      }
      if (args[0] === "api" && args[2]?.includes("/dependencies/blocked_by")) {
        return {
          exitCode: 0,
          stdout: overrides.blockersNdjson ?? "",
          stderr: "",
        };
      }
      if (args[0] === "api" && args[2]?.includes("/sub_issues")) {
        return {
          exitCode: 0,
          stdout: overrides.subsNdjson ?? "",
          stderr: "",
        };
      }
      if (
        args[0] === "issue" &&
        args[1] === "develop" &&
        args.includes("--list")
      ) {
        return {
          exitCode: 0,
          stdout: overrides.developList ?? "",
          stderr: "",
        };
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

  test("refuses URL repository mismatch, closed issues, and open blockers", async () => {
    const { runtime: rRepo, stderr: errRepo } = createMockRuntime(
      makeDefaultPreflightHandler({
        originUrl: "https://github.com/AhmedHanye/devtools.git",
      }),
    );
    expect(
      await runTicketStart(["https://github.com/other/repo/issues/183"], rRepo),
    ).toBe(1);
    expect(errRepo.join("\n")).toContain("does not match origin repository");

    const { runtime: rClosed, stderr: errClosed } = createMockRuntime(
      makeDefaultPreflightHandler({
        issueJson: {
          number: 183,
          title: "Done task",
          state: "CLOSED",
          url: "https://github.com/AhmedHanye/devtools/issues/183",
          labels: [],
          assignees: [],
        },
      }),
    );
    expect(await runTicketStart(["183"], rClosed)).toBe(1);
    expect(errClosed.join("\n")).toContain("CLOSED");

    const { runtime: rBlocked, stderr: errBlocked } = createMockRuntime(
      makeDefaultPreflightHandler({
        blockersNdjson:
          '{"number":180,"title":"Prerequisite","state":"open"}\n',
      }),
    );
    expect(await runTicketStart(["183"], rBlocked)).toBe(1);
    expect(errBlocked.join("\n")).toContain("#180 Prerequisite");
  });
});

describe("runTicketStart dry-run and Spec visibility", () => {
  test("previews new branch, worktree, bun install, and project-status --dry-run without mutating", async () => {
    const { runtime, stdout, calls, createdDirs } = createMockRuntime(
      (cmd, args) => {
        if (cmd.endsWith("project-status.sh")) {
          return {
            exitCode: 0,
            stdout: '[dry-run] Would set #183 to "In Progress" on Project #8\n',
            stderr: "",
          };
        }
        return makeDefaultPreflightHandler()(cmd, args);
      },
    );

    expect(await runTicketStart(["183", "--dry-run"], runtime)).toBe(0);
    const out = stdout.join("\n");
    expect(out).toContain("[dry-run] Issue: #183 Refine tooling");
    expect(out).toContain("Labels: type:infra, area:tooling");
    expect(out).toContain("git pull --ff-only origin main");
    expect(out).toContain("gh issue develop 183 --base main");
    expect(out).toContain("/home/agent/worktrees/repo/<linked-branch>");
    expect(out).toContain("bun install");
    expect(out).toContain('Would set #183 to "In Progress"');
    expect(createdDirs).toEqual([]);
    expect(calls.some((c) => c.cmd === "git" && c.args[0] === "pull")).toBe(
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
      developList:
        "183-refine-tooling\thttps://github.com/AhmedHanye/devtools/tree/183-refine-tooling\n",
      worktreePorcelain: `worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree ${wtPath}\nHEAD def\nbranch refs/heads/183-refine-tooling\n`,
    });

    const {
      runtime: rWithNm,
      stdout: outWithNm,
      calls: callsWithNm,
    } = createMockRuntime(baseHandler, {
      existingPaths: [`${wtPath}/node_modules`],
    });
    expect(
      await runTicketStart(["183", "--dry-run", "--no-project"], rWithNm),
    ).toBe(0);
    expect(outWithNm.join("\n")).toContain(`reuse worktree ${wtPath}`);
    expect(outWithNm.join("\n")).toContain("skip bun install");
    expect(outWithNm.join("\n")).toContain("skipped (--no-project)");
    expect(callsWithNm.some((c) => c.cmd.endsWith("project-status.sh"))).toBe(
      false,
    );

    const { runtime: rNoNm, stdout: outNoNm } = createMockRuntime(baseHandler);
    expect(
      await runTicketStart(["183", "--dry-run", "--no-project"], rNoNm),
    ).toBe(0);
    expect(outNoNm.join("\n")).toContain(
      "run bun install (node_modules missing)",
    );
  });

  test("reports open sub-issue count when starting a type:spec issue", async () => {
    const { runtime, stdout } = createMockRuntime(
      makeDefaultPreflightHandler({
        issueJson: {
          number: 138,
          title: "Standalone binary",
          state: "OPEN",
          url: "https://github.com/AhmedHanye/devtools/issues/138",
          labels: [{ name: "type:spec" }, { name: "area:cli" }],
          assignees: [],
        },
        subsNdjson:
          '{"number":140,"state":"open"}\n{"number":141,"state":"closed"}\n{"number":142,"state":"open"}\n',
      }),
    );

    expect(
      await runTicketStart(["138", "--dry-run", "--no-project"], runtime),
    ).toBe(0);
    expect(stdout.join("\n")).toContain("Open sub-issues: 2");
  });
});

describe("runTicketStart execution, reuse, and partial failure", () => {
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
  });

  test("creates new worktree, installs deps, updates project board, and prints summary", async () => {
    let createdBranch = false;
    const { runtime, stdout, calls, createdDirs } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "issue" && args[1] === "develop") {
          if (args.includes("--base")) {
            createdBranch = true;
            return { exitCode: 0, stdout: "", stderr: "" };
          }
          if (args.includes("--list")) {
            return {
              exitCode: 0,
              stdout: createdBranch
                ? "183-refine-tooling\thttps://github.com/AhmedHanye/devtools/tree/183-refine-tooling\n"
                : "",
              stderr: "",
            };
          }
        }
        if (cmd.endsWith("project-status.sh")) {
          return {
            exitCode: 0,
            stdout: "Updated #183 -> In Progress on Project #8\n",
            stderr: "",
          };
        }
        return makeDefaultPreflightHandler()(cmd, args);
      },
    );

    expect(
      await runTicketStart(
        ["https://github.com/ahmedhanye/devtools/issues/183"],
        runtime,
      ),
    ).toBe(0);

    const pullIdx = calls.findIndex(
      (c) => c.cmd === "git" && c.args[0] === "pull",
    );
    const editIdx = calls.findIndex(
      (c) => c.cmd === "gh" && c.args[1] === "edit",
    );
    expect(pullIdx).toBeGreaterThan(-1);
    expect(editIdx).toBeGreaterThan(pullIdx);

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
    expect(bunInstall?.cwd).toBe(
      "/home/agent/worktrees/repo/183-refine-tooling",
    );

    const out = stdout.join("\n");
    expect(out).toContain("Issue: #183 Refine tooling");
    expect(out).toContain("Branch: 183-refine-tooling");
    expect(out).toContain(
      "Worktree: /home/agent/worktrees/repo/183-refine-tooling (created, dependencies installed)",
    );
    expect(out).toContain("Project: Updated #183 -> In Progress on Project #8");
    expect(out).toContain(
      "Next: cd /home/agent/worktrees/repo/183-refine-tooling",
    );

    const wtSpecPath = "/home/agent/worktrees/repo/138-spec";
    const { runtime: rSpec, stdout: outSpec } = createMockRuntime(
      makeDefaultPreflightHandler({
        issueJson: {
          number: 138,
          title: "Spec item",
          state: "OPEN",
          url: "https://github.com/AhmedHanye/devtools/issues/138",
          labels: [{ name: "type:spec" }],
          assignees: [],
        },
        subsNdjson: '{"number":139,"state":"open"}\n',
        developList:
          "138-spec\thttps://github.com/AhmedHanye/devtools/tree/138-spec\n",
        worktreePorcelain: `worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree ${wtSpecPath}\nHEAD def\nbranch refs/heads/138-spec\n`,
      }),
      { existingPaths: [`${wtSpecPath}/node_modules`] },
    );
    expect(await runTicketStart(["138", "--no-project"], rSpec)).toBe(0);
    expect(outSpec.join("\n")).toContain("Open sub-issues: 1");
  });

  test("refuses when target worktree path already exists outside git worktree list", async () => {
    const targetWt = "/home/agent/worktrees/repo/183-refine-tooling";
    const { runtime, stderr, calls } = createMockRuntime(
      makeDefaultPreflightHandler({
        developList:
          "183-refine-tooling\thttps://github.com/AhmedHanye/devtools/tree/183-refine-tooling\n",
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
      developList:
        "183-refine-tooling\thttps://github.com/AhmedHanye/devtools/tree/183-refine-tooling\n",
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

  test("prints ready worktree summary and exits 1 when project-status.sh fails, and handles empty branch or bad JSON", async () => {
    const wtPath = "/home/agent/worktrees/repo/183-refine-tooling";
    const {
      runtime: rProjFail,
      stdout: outProjFail,
      stderr: errProjFail,
    } = createMockRuntime(
      (cmd, args) => {
        if (cmd.endsWith("project-status.sh")) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "resource not found, please check the URL",
          };
        }
        return makeDefaultPreflightHandler({
          developList:
            "183-refine-tooling\thttps://github.com/AhmedHanye/devtools/tree/183-refine-tooling\n",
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
      makeDefaultPreflightHandler({ developList: "" }),
    );
    expect(await runTicketStart(["183"], rEmptyBranch)).toBe(1);
    expect(errEmptyBranch.join("\n")).toContain(
      "Failed to resolve linked branch",
    );

    const { runtime: rBadJson, stderr: errBadJson } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "issue" && args[1] === "view") {
          return { exitCode: 0, stdout: '{"unexpected":true}', stderr: "" };
        }
        return makeDefaultPreflightHandler()(cmd, args);
      },
    );
    expect(await runTicketStart(["183"], rBadJson)).toBe(1);
    expect(errBadJson.join("\n")).toContain("Unexpected JSON shape");
  });
});

describe("createDefaultRuntime & runTicketStartMain", () => {
  test("executes commands, fs helpers, canonicalPath, and stream writers in an isolated temp dir", async () => {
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
