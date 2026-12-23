import { describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  areAllPathsNonRuntime,
  countCodeRabbitSelectedFiles,
  createDefaultRuntime,
  detectIssueNumber,
  extractStackPrNumbers,
  formatUsage,
  parseCodeRabbitPathFilters,
  parseNumstat,
  parsePullRequestArgs,
  runPullRequestCli,
  validatePrTitle,
  type CommandResult,
  type PullRequestRuntime,
} from "./pull-request";
import { runWorkflowCliMain } from "../workflow-runtime/workflow-runtime";

interface FakeExecCall {
  cmd: string;
  args: readonly string[];
  env?: Record<string, string | undefined>;
}

function createFakeRuntime(options?: {
  files?: Record<string, string>;
  execHandler?: (
    cmd: string,
    args: readonly string[],
    env?: Record<string, string | undefined>,
  ) => CommandResult;
}): {
  runtime: PullRequestRuntime;
  calls: FakeExecCall[];
  stdout: string[];
  stderr: string[];
} {
  const files = options?.files ?? {};
  const calls: FakeExecCall[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];

  const runtime: PullRequestRuntime = {
    exec: async (cmd, args, opts) => {
      calls.push({ cmd, args, env: opts?.env });
      if (options?.execHandler) {
        return options.execHandler(cmd, args, opts?.env);
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    },
    writeStdout: (msg) => stdout.push(msg),
    writeStderr: (msg) => stderr.push(msg),
    homeDir: "/tmp/home",
    fileExists: (path) => path in files,
    readText: (path) => {
      if (!(path in files)) {
        throw new Error(`Missing fake file: ${path}`);
      }
      return files[path] ?? "";
    },
    withTempFile: async (_prefix, _content, fn) => fn("/tmp/fake-body.md"),
  };

  return { runtime, calls, stdout, stderr };
}

describe("parsePullRequestArgs & formatUsage", () => {
  test("prints usage on --help or empty argv", async () => {
    const { runtime, stdout } = createFakeRuntime();
    expect(await runPullRequestCli([], runtime)).toBe(0);
    expect(stdout[0]).toContain("Usage: bun run pr <subcommand>");
    expect(formatUsage()).toContain("context");
    expect(formatUsage()).toContain("stack-ready");
    expect(formatUsage()).toContain("wait");
    expect(formatUsage()).toContain("0");
    expect(formatUsage()).toContain("1");
    expect(formatUsage()).toContain("3");
    expect(formatUsage()).toContain("10s");
    expect(formatUsage()).toContain("15s");
    expect(formatUsage()).not.toContain("--check-items");
  });

  test("parses create, update, context, and stack-ready options", () => {
    expect(
      parsePullRequestArgs([
        "create",
        "--mode",
        "stack",
        "--layer",
        "183-stack/01-core|chore(scripts): add pr cli|b1.md|area:tooling,type:infra",
        "--layer",
        "183-stack/02-docs|docs: update pr guide|b2.md|area:docs,type:docs",
        "--issue",
        "183",
        "--no-atomic",
        "--dry-run",
      ]),
    ).toMatchObject({
      command: "create",
      mode: "stack",
      issue: 183,
      noAtomic: true,
      dryRun: true,
    });

    expect(() =>
      parsePullRequestArgs([
        "create",
        "--mode",
        "single",
        "--title",
        "chore: x",
        "--body-file",
        "b.md",
        "--check-items",
        "Item",
      ]),
    ).toThrow("Unknown create option: --check-items");

    expect(parsePullRequestArgs(["context"])).toEqual({
      command: "context",
      help: false,
      base: "main",
      issue: undefined,
      json: false,
    });
    expect(
      parsePullRequestArgs([
        "context",
        "--base",
        "origin/release",
        "--issue",
        "217",
        "--json",
      ]),
    ).toEqual({
      command: "context",
      help: false,
      base: "origin/release",
      issue: 217,
      json: true,
    });

    expect(
      parsePullRequestArgs([
        "update",
        "185",
        "--title",
        "docs: sync pr guide",
        "--labels",
        "area:docs,type:docs",
        "--assign-self",
      ]),
    ).toEqual({
      command: "update",
      help: false,
      prNumber: 185,
      title: "docs: sync pr guide",
      bodyFile: undefined,
      labels: ["area:docs", "type:docs"],
      assignSelf: true,
      dryRun: false,
    });

    expect(parsePullRequestArgs(["stack-ready", "181"])).toEqual({
      command: "stack-ready",
      help: false,
      target: 181,
    });

    expect(parsePullRequestArgs(["wait"])).toEqual({
      command: "wait",
      help: false,
      prNumber: undefined,
      timeoutSec: 1800,
      intervalSec: 15,
      settleSec: 10,
      commentWaitSec: 120,
    });

    expect(
      parsePullRequestArgs([
        "wait",
        "183",
        "--timeout",
        "900",
        "--interval",
        "30",
        "--settle",
        "0",
        "--comment-wait",
        "90",
      ]),
    ).toEqual({
      command: "wait",
      help: false,
      prNumber: 183,
      timeoutSec: 900,
      intervalSec: 30,
      settleSec: 0,
      commentWaitSec: 90,
    });
    expect(parsePullRequestArgs(["wait", "--comment-wait", "0"])).toMatchObject(
      {
        command: "wait",
        commentWaitSec: 0,
      },
    );
    expect(formatUsage()).toContain("--comment-wait");
    expect(() => parsePullRequestArgs(["wait", "--json"])).toThrow(
      /Unknown wait option/,
    );
    expect(() =>
      parsePullRequestArgs(["wait", "--greptile-grace", "0"]),
    ).toThrow(/Unknown wait option/);
  });

  test("rejects invalid arguments cleanly with exit 2", async () => {
    const { runtime, stderr } = createFakeRuntime();
    expect(await runPullRequestCli(["unknown"], runtime)).toBe(2);
    expect(stderr[0]).toContain("Unknown subcommand");

    expect(() =>
      parsePullRequestArgs(["create", "--mode", "single"]),
    ).toThrow();
    expect(() =>
      parsePullRequestArgs([
        "create",
        "--mode",
        "stack",
        "--layer",
        "only-one|t|b",
      ]),
    ).toThrow();
    expect(() => parsePullRequestArgs(["update", "185"])).toThrow();
    expect(() => parsePullRequestArgs(["wait", "--timeout", "0"])).toThrow();
    expect(() => parsePullRequestArgs(["wait", "--timeout", "-1"])).toThrow(
      /Invalid --timeout/,
    );
    expect(() => parsePullRequestArgs(["wait", "--interval", "-1"])).toThrow(
      /Invalid --interval/,
    );
    expect(() => parsePullRequestArgs(["wait", "--settle", "-1"])).toThrow(
      /Invalid --settle/,
    );
    expect(() => parsePullRequestArgs(["wait", "--settle", "abc"])).toThrow();
    expect(() =>
      parsePullRequestArgs(["wait", "--comment-wait", "-1"]),
    ).toThrow(/Invalid --comment-wait/);
    expect(() =>
      parsePullRequestArgs(["wait", "--comment-wait", "abc"]),
    ).toThrow();
    expect(() => parsePullRequestArgs(["preflight"])).toThrow(
      /Unknown subcommand/,
    );
    expect(() => parsePullRequestArgs(["verify"])).toThrow(
      /Unknown subcommand/,
    );
    expect(() =>
      parsePullRequestArgs(["update", "0", "--assign-self"]),
    ).toThrow(/Invalid PR number/);
  });
});

describe("validatePrTitle & release safety", () => {
  test("accepts valid Conventional Commit titles within 65/64 chars", () => {
    expect(
      validatePrTitle("chore(scripts): add pull-request workflow cli", {
        changedPaths: ["scripts/workflow/pull-request.ts"],
      }),
    ).toMatchObject({ valid: true, errors: [] });

    expect(
      validatePrTitle("a".repeat(65).replace(/^a+/, "chore: "), {
        prNumber: 999,
      }),
    ).toMatchObject({ valid: false });
  });

  test("enforces 64-char limit at PR #1000+", () => {
    const title65 = `chore: ${"a".repeat(58)}`;
    expect(title65.length).toBe(65);
    expect(validatePrTitle(title65, { prNumber: 999 }).valid).toBe(true);
    expect(validatePrTitle(title65, { prNumber: 1000 }).valid).toBe(false);
  });

  test("rejects bad types, slash sub-scopes, leading whitespace, uppercase, period, #123, and non-runtime feat", () => {
    expect(validatePrTitle("bad(cli): nope").valid).toBe(false);
    expect(validatePrTitle("chore(cli/audit): nope").valid).toBe(false);
    expect(validatePrTitle("chore:  double space").valid).toBe(false);
    expect(validatePrTitle("chore: Capitalized").valid).toBe(false);
    expect(validatePrTitle("chore: ends with period.").valid).toBe(false);
    expect(validatePrTitle("chore: refs #183").valid).toBe(false);
    expect(
      validatePrTitle("feat(site): update landing copy", {
        changedPaths: [
          "site/content/docs/index.mdx",
          "docs/contributing/pull-request.md",
        ],
      }).valid,
    ).toBe(false);
    expect(
      areAllPathsNonRuntime([
        "docs/a.md",
        ".agents/skills/pull-request/SKILL.md",
      ]),
    ).toBe(true);
    expect(areAllPathsNonRuntime(["apps/cli/src/cli.ts", "docs/a.md"])).toBe(
      false,
    );
  });
});

describe("CodeRabbit path filters & diff parsing", () => {
  test("parses numstat and counts CodeRabbit-selected files accurately", () => {
    const stats = parseNumstat(
      "10\t2\tapps/cli/src/cli.ts\n-\t-\tassets/logo.png\n50\t0\t.scratch/tmp.md\n5\t1\tbun.lock",
    );
    expect(stats).toHaveLength(4);
    expect(stats[1]).toEqual({
      path: "assets/logo.png",
      additions: 0,
      deletions: 0,
    });

    const yaml = `
reviews:
  path_filters:
    - "!.scratch/**"
    - "!**/coverage/**"
`;
    const filters = parseCodeRabbitPathFilters(yaml);
    const selected = countCodeRabbitSelectedFiles(
      stats.map((s) => s.path),
      filters,
    );
    expect(selected).toBe(2);
  });
});

describe("detectIssueNumber & extractStackPrNumbers", () => {
  test("detects issue number from explicit override, PR body keywords, or branch prefix", () => {
    expect(
      detectIssueNumber({
        explicitIssue: 99,
        body: "Closes #42",
        branch: "10-other",
      }),
    ).toBe(99);
    expect(
      detectIssueNumber({ body: "Fixes #42\nMore text", branch: "10-other" }),
    ).toBe(42);
    expect(detectIssueNumber({ body: "Resolves #77", branch: "main" })).toBe(
      77,
    );
    expect(
      detectIssueNumber({ body: "Part of #55", branch: "feature/x" }),
    ).toBe(55);
    expect(
      detectIssueNumber({ body: "No issue ref", branch: "217-refine-docs" }),
    ).toBe(217);
    expect(
      detectIssueNumber({ body: "No issue ref", branch: "chore/cleanup" }),
    ).toBeUndefined();
  });

  test("extracts PR numbers from gh stack view --json shapes", () => {
    expect(
      extractStackPrNumbers(
        JSON.stringify({
          branches: [{ pr: { number: 179 } }, { pullRequest: { number: 180 } }],
        }),
      ),
    ).toEqual([179, 180]);
  });
});

describe("runPullRequestCli subcommands", () => {
  test("create --dry-run runs preflight, title/release-safety checks, and skips verify/push", async () => {
    const manyFiles = Array.from(
      { length: 105 },
      (_, i) => `1\t0\tpackages/core/src/f${i}.ts`,
    ).join("\n");
    const { runtime, calls, stdout } = createFakeRuntime({
      files: {
        ".coderabbit.yaml": 'reviews:\n  path_filters:\n    - "!.scratch/**"',
        "body.md": "## Summary\n",
      },
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "status")
          return { exitCode: 0, stdout: "M dirty.ts\n", stderr: "" };
        if (cmd === "git" && args[0] === "branch")
          return { exitCode: 0, stdout: "183-pr-redesign\n", stderr: "" };
        if (cmd === "git" && args[0] === "diff")
          return { exitCode: 0, stdout: manyFiles, stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    const code = await runPullRequestCli(
      [
        "create",
        "--mode",
        "single",
        "--title",
        "feat(core): add many files",
        "--body-file",
        "body.md",
        "--issue",
        "183",
        "--dry-run",
      ],
      runtime,
    );
    expect(code).toBe(0);
    expect(
      stdout.some((l) => l.includes("exceed the 100-file OSS limit")),
    ).toBe(true);
    expect(stdout.some((l) => l.includes("uncommitted changes"))).toBe(true);
    expect(
      stdout.some((l) => l.includes("[dry-run] gh pr create --base main")),
    ).toBe(true);
    expect(calls.some((c) => c.cmd === "bun")).toBe(false);
    expect(calls.some((c) => c.cmd === "gh" && c.args[0] === "pr")).toBe(false);
  });

  test("create single mode runs verify and lint:workflows, pushes, creates PR, and syncs issue + project", async () => {
    const { runtime, calls, stdout } = createFakeRuntime({
      files: { "body.md": "## Summary\n\nCloses #183\n" },
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "status") {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "183-pr-redesign\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "diff") {
          return {
            exitCode: 0,
            stdout: "10\t2\tpackages/core/src/index.ts\n",
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "create") {
          return {
            exitCode: 0,
            stdout: "https://github.com/AhmedHanye/devtools/pull/185\n",
            stderr: "",
          };
        }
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
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  planningStatuses: {
                    nodes: [{ id: "IS_REV", name: "In review" }],
                  },
                  issue: {
                    id: "I_183",
                    number: 183,
                    state: "OPEN",
                    projectItems: {
                      nodes: [{ id: "PVTI_183", project: { number: 8 } }],
                    },
                  },
                },
              },
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "issue" && args[1] === "view") {
          return { exitCode: 0, stdout: "- [ ] Add PR CLI\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "ok-out", stderr: "" };
      },
    });

    const code = await runPullRequestCli(
      [
        "create",
        "--mode",
        "single",
        "--base",
        "origin/release",
        "--title",
        "feat(core): add pull-request cli",
        "--body-file",
        "body.md",
        "--labels",
        "area:tooling,type:infra",
      ],
      runtime,
    );
    expect(code).toBe(0);
    expect(calls.some((c) => c.cmd === "gh" && c.args[0] === "issue")).toBe(
      false,
    );
    expect(
      calls
        .filter((c) => c.cmd === "bun")
        .map((c) => `${c.cmd} ${c.args.join(" ")}`),
    ).toEqual(["bun run verify:check", "bun run lint:workflows"]);
    expect(stdout).toContain(
      "Running bun run verify:check (BASE_REF=origin/release)...",
    );
    expect(stdout).toContain(
      "Running bun run lint:workflows (BASE_REF=origin/release)...",
    );
    expect(calls.find((c) => c.cmd === "bun")?.env?.BASE_REF).toBe(
      "origin/release",
    );
    expect(
      calls.find((c) => c.cmd === "git" && c.args[0] === "push")?.env?.BASE_REF,
    ).toBe("origin/release");
    const prCreateCall = calls.find(
      (c) => c.cmd === "gh" && c.args[0] === "pr" && c.args[1] === "create",
    );
    expect(prCreateCall?.args).toContain("--base");
    expect(prCreateCall?.args).toContain("release");
    expect(stdout.some((l) => l.includes("/pull/185"))).toBe(true);
    expect(stdout).toContain("Updated #183 native status -> In review");
    expect(stdout).toContain("Updated #183 -> In Review on Project #8");
    expect(
      calls.some(
        (c) => c.cmd === "gh" && c.args[0] === "api" && c.args[1] === "graphql",
      ),
    ).toBe(true);
  });

  test("create aborts before push when dirty tree, release-safety, or verify fails", async () => {
    const dirtyLive = createFakeRuntime({
      files: { "body.md": "body" },
      execHandler: (cmd, args) =>
        cmd === "git" && args[0] === "status"
          ? { exitCode: 0, stdout: "M dirty.ts\n", stderr: "" }
          : { exitCode: 0, stdout: "", stderr: "" },
    });
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "single",
          "--title",
          "chore: ok",
          "--body-file",
          "body.md",
        ],
        dirtyLive.runtime,
      ),
    ).toBe(1);
    expect(dirtyLive.stderr[0]).toContain("uncommitted changes");
    expect(dirtyLive.calls.some((c) => c.cmd === "bun")).toBe(false);

    const nonRuntimeFeat = createFakeRuntime({
      files: { "body.md": "body" },
      execHandler: (cmd, args) =>
        cmd === "git" && args[0] === "diff"
          ? {
              exitCode: 0,
              stdout: "5\t1\tdocs/contributing/pull-request.md\n",
              stderr: "",
            }
          : { exitCode: 0, stdout: "", stderr: "" },
    });
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "single",
          "--title",
          "feat(docs): wrong type",
          "--body-file",
          "body.md",
        ],
        nonRuntimeFeat.runtime,
      ),
    ).toBe(1);
    expect(nonRuntimeFeat.stderr[0]).toContain("Release-triggering type");
    expect(nonRuntimeFeat.calls.some((c) => c.cmd === "bun")).toBe(false);

    const verifyFail = createFakeRuntime({
      files: { "body.md": "body" },
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "diff") {
          return { exitCode: 0, stdout: "4\t2\tbun.lock\n", stderr: "" };
        }
        if (cmd === "bun" && args[1] === "lint:workflows") {
          return { exitCode: 1, stdout: "", stderr: "workflow lint failed" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "single",
          "--base",
          "origin/release",
          "--title",
          "chore: ok",
          "--body-file",
          "body.md",
        ],
        verifyFail.runtime,
      ),
    ).toBe(1);
    expect(
      verifyFail.calls
        .filter((c) => c.cmd === "bun")
        .map((c) => `${c.cmd} ${c.args.join(" ")}`),
    ).toEqual(["bun run verify:check", "bun run lint:workflows"]);
    expect(
      verifyFail.calls.find(
        (c) => c.cmd === "bun" && c.args[1] === "lint:workflows",
      )?.env?.BASE_REF,
    ).toBe("origin/release");
    expect(
      verifyFail.stderr.some((l) => l.includes("workflow lint failed")),
    ).toBe(true);
    expect(verifyFail.stderr).toContain(
      "bun run lint:workflows failed with exit code 1.",
    );
    expect(
      verifyFail.calls.some((c) => c.cmd === "git" && c.args[0] === "push"),
    ).toBe(false);
  });

  test("create stack mode runs preflight, verify, init, submit, patch, open, upstream sync, and issue sync", async () => {
    const { runtime, calls, stdout } = createFakeRuntime({
      files: {
        "b1.md": "Layer 1",
        "b2.md": "Layer 2",
      },
      execHandler: (cmd, args) => {
        if (
          cmd === "git" &&
          args[0] === "branch" &&
          args[1] === "--show-current"
        ) {
          return { exitCode: 0, stdout: "183-stack/02-docs\n", stderr: "" };
        }
        if (cmd === "gh" && args[0] === "stack" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              branches: [{ pr: { number: 190 } }, { pr: { number: 191 } }],
            }),
            stderr: "",
          };
        }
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
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  planningStatuses: {
                    nodes: [{ id: "IS_REV", name: "In review" }],
                  },
                  issue: {
                    id: "I_183",
                    number: 183,
                    state: "OPEN",
                    projectItems: {
                      nodes: [{ id: "PVTI_183", project: { number: 8 } }],
                    },
                  },
                },
              },
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "api" && args[1] === "user") {
          return { exitCode: 0, stdout: "AhmedHanye\n", stderr: "" };
        }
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
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  planningStatuses: {
                    nodes: [{ id: "IS_REV", name: "In review" }],
                  },
                  issue: {
                    id: "I_183",
                    number: 183,
                    state: "OPEN",
                    projectItems: {
                      nodes: [{ id: "PVTI_183", project: { number: 8 } }],
                    },
                  },
                },
              },
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "issue" && args[1] === "view") {
          return { exitCode: 0, stdout: "Initial body", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    const code = await runPullRequestCli(
      [
        "create",
        "--mode",
        "stack",
        "--layer",
        "183-stack/01-cli|chore(scripts): add cli|b1.md|area:tooling",
        "--layer",
        "183-stack/02-docs|docs: add guide|b2.md|area:docs",
        "--issue",
        "183",
      ],
      runtime,
    );
    expect(code).toBe(0);
    const submitCalls = calls.filter(
      (c) => c.cmd === "gh" && c.args[0] === "stack" && c.args[1] === "submit",
    );
    expect(submitCalls.length).toBe(2);
    for (const submitCall of submitCalls) {
      expect(submitCall.env?.BASE_REF).toBe("origin/main");
    }
    expect(
      calls.some(
        (c) =>
          c.cmd === "git" &&
          c.args[0] === "branch" &&
          c.args[1]?.startsWith("--set-upstream-to=origin/"),
      ),
    ).toBe(true);
    expect(stdout.some((l) => l.includes("Opened stack PR #190"))).toBe(true);
    expect(stdout).toContain("Updated #183 -> In Review on Project #8");
  });

  test("create stack mode validates each layer title against its own changed files", async () => {
    const { runtime, calls, stderr } = createFakeRuntime({
      files: {
        "b1.md": "Layer 1",
        "b2.md": "Layer 2",
      },
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "diff" && args[1] === "--numstat") {
          const range = args[2] ?? "";
          if (range === "origin/main...183-stack/01-cli") {
            return {
              exitCode: 0,
              stdout: "10\t0\tpackages/core/src/index.ts\n",
              stderr: "",
            };
          }
          if (range === "183-stack/01-cli...183-stack/02-docs") {
            return {
              exitCode: 0,
              stdout: "5\t0\tdocs/contributing/pull-request.md\n",
              stderr: "",
            };
          }
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    const code = await runPullRequestCli(
      [
        "create",
        "--mode",
        "stack",
        "--layer",
        "183-stack/01-cli|feat(core): add api|b1.md|area:core",
        "--layer",
        "183-stack/02-docs|feat(docs): add guide|b2.md|area:docs",
        "--dry-run",
      ],
      runtime,
    );
    expect(code).toBe(1);
    expect(stderr[0]).toContain('Layer "183-stack/02-docs" invalid title');
    expect(stderr[0]).toContain("Release-triggering type");
    expect(calls.some((c) => c.cmd === "bun")).toBe(false);
  });

  test("create stack mode fails fast when git diff --numstat fails for a layer", async () => {
    const { runtime, calls, stderr } = createFakeRuntime({
      files: {
        "b1.md": "Layer 1",
        "b2.md": "Layer 2",
      },
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "diff" && args[1] === "--numstat") {
          const range = args[2] ?? "";
          if (range === "183-stack/01-cli...183-stack/02-missing") {
            return {
              exitCode: 128,
              stdout: "",
              stderr: "fatal: ambiguous argument",
            };
          }
          return {
            exitCode: 0,
            stdout: "10\t0\tpackages/core/src/index.ts\n",
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    const code = await runPullRequestCli(
      [
        "create",
        "--mode",
        "stack",
        "--layer",
        "183-stack/01-cli|feat(core): add api|b1.md|area:core",
        "--layer",
        "183-stack/02-missing|feat(docs): bad ref|b2.md|area:docs",
        "--dry-run",
      ],
      runtime,
    );
    expect(code).toBe(1);
    expect(stderr[0]).toContain("183-stack/01-cli");
    expect(stderr[0]).toContain("183-stack/02-missing");
    expect(stderr[0]).toContain("fatal: ambiguous argument");
    expect(calls.some((c) => c.cmd === "bun")).toBe(false);
  });

  test("create stack mode fails before verify when current branch does not match top layer", async () => {
    const { runtime, calls, stderr } = createFakeRuntime({
      files: {
        "b1.md": "Layer 1",
        "b2.md": "Layer 2",
      },
      execHandler: (cmd, args) => {
        if (
          cmd === "git" &&
          args[0] === "branch" &&
          args[1] === "--show-current"
        ) {
          return { exitCode: 0, stdout: "183-stack/01-cli\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    const code = await runPullRequestCli(
      [
        "create",
        "--mode",
        "stack",
        "--layer",
        "183-stack/01-cli|chore(scripts): add cli|b1.md|area:tooling",
        "--layer",
        "183-stack/02-docs|docs: add guide|b2.md|area:docs",
      ],
      runtime,
    );
    expect(code).toBe(1);
    expect(stderr[0]).toContain(
      'Stack creation must run from the top layer branch "183-stack/02-docs"',
    );
    expect(stderr[0]).toContain('current branch: "183-stack/01-cli"');
    expect(calls.some((c) => c.cmd === "bun")).toBe(false);
    expect(calls.some((c) => c.cmd === "gh" && c.args[0] === "stack")).toBe(
      false,
    );

    const { runtime: detachedRt, stderr: detachedErr } = createFakeRuntime({
      files: { "b1.md": "Layer 1", "b2.md": "Layer 2" },
      execHandler: () => ({ exitCode: 0, stdout: "", stderr: "" }),
    });
    const detachedCode = await runPullRequestCli(
      [
        "create",
        "--mode",
        "stack",
        "--layer",
        "183-stack/01-cli|chore(scripts): add cli|b1.md|area:tooling",
        "--layer",
        "183-stack/02-docs|docs: add guide|b2.md|area:docs",
      ],
      detachedRt,
    );
    expect(detachedCode).toBe(1);
    expect(detachedErr[0]).toContain('current branch: "(detached)"');
  });

  test("create single mode --dry-run fails when git diff --numstat fails", async () => {
    const { runtime, stderr } = createFakeRuntime({
      files: { "body.md": "Single PR body" },
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "diff" && args[1] === "--numstat") {
          return {
            exitCode: 128,
            stdout: "",
            stderr: "fatal: bad revision origin/main...HEAD",
          };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    const code = await runPullRequestCli(
      [
        "create",
        "--mode",
        "single",
        "--title",
        "chore(scripts): fix preflight",
        "--body-file",
        "body.md",
        "--labels",
        "area:tooling",
        "--dry-run",
      ],
      runtime,
    );
    expect(code).toBe(1);
    expect(stderr[0]).toContain("Failed to diff origin/main...HEAD");
    expect(stderr[0]).toContain("fatal: bad revision origin/main...HEAD");
  });

  test("update patches PR metadata and supports --dry-run", async () => {
    const { runtime, stdout } = createFakeRuntime({
      files: { "body.md": "Updated" },
    });
    const code = await runPullRequestCli(
      [
        "update",
        "185",
        "--title",
        "docs: update pr guide",
        "--body-file",
        "body.md",
        "--labels",
        "area:docs",
        "--assign-self",
        "--dry-run",
      ],
      runtime,
    );
    expect(code).toBe(0);
    expect(
      stdout.some((l) => l.includes("[dry-run] gh api --method PATCH")),
    ).toBe(true);
  });

  test("stack-ready checks approvals, unresolved threads, checks, and stack collisions", async () => {
    const { runtime, stdout } = createFakeRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "stack" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ branches: [{ pr: { number: 190 } }] }),
            stderr: "",
          };
        }
        if (
          cmd === "gh" &&
          args[0] === "api" &&
          args[2] === "repos/{owner}/{repo}/stacks"
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              { number: 192, open: true, pull_requests: [{ number: 190 }] },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: 190,
              title: "chore(scripts): add cli",
              headRefOid: "abc123",
              reviewDecision: "APPROVED",
              state: "OPEN",
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    reviewThreads: { nodes: [{ isResolved: true }] },
                  },
                },
              },
            }),
            stderr: "",
          };
        }
        if (
          cmd === "gh" &&
          args[0] === "api" &&
          args[2]?.includes("check-runs")
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              check_runs: [{ status: "completed", conclusion: "success" }],
            }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    expect(await runPullRequestCli(["stack-ready", "190"], runtime)).toBe(0);
    expect(stdout[1]).toContain("#190");
    expect(stdout[1]).toContain("APPROVED");
  });

  test("stack-ready accepts current stack number target and ignores non-array stack JSONL chunks", async () => {
    const viewedPrs: string[] = [];
    let stacksResponse = JSON.stringify([
      {
        number: 192,
        open: true,
        pull_requests: [{ number: 190 }, { number: 191 }],
      },
    ]);

    const { runtime, stdout } = createFakeRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "stack" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              branches: [{ pr: { number: 190 } }, { pr: { number: 191 } }],
            }),
            stderr: "",
          };
        }
        if (
          cmd === "gh" &&
          args[0] === "api" &&
          args[2] === "repos/{owner}/{repo}/stacks"
        ) {
          return {
            exitCode: 0,
            stdout: stacksResponse,
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
          const prNum = args[2] ?? "";
          viewedPrs.push(prNum);
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: Number(prNum),
              title: `chore(scripts): pr ${prNum}`,
              headRefOid: `sha-${prNum}`,
              reviewDecision: "APPROVED",
              state: "OPEN",
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "api" && args[1] === "graphql") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    reviewThreads: { nodes: [{ isResolved: true }] },
                  },
                },
              },
            }),
            stderr: "",
          };
        }
        if (
          cmd === "gh" &&
          args[0] === "api" &&
          args[2]?.includes("check-runs")
        ) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              check_runs: [{ status: "completed", conclusion: "success" }],
            }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    // Passing the current stack number (192) checks all PRs in the stack.
    expect(await runPullRequestCli(["stack-ready", "192"], runtime)).toBe(0);
    expect(viewedPrs).toEqual(["190", "191"]);
    expect(stdout[1]).toContain("#190");
    expect(stdout[2]).toContain("#191");

    // Non-array JSONL chunks in stacks response are ignored and target PR stops at 190.
    viewedPrs.length = 0;
    stdout.length = 0;
    stacksResponse = `${JSON.stringify({ open: true, number: 190 })}\n${JSON.stringify(
      [
        {
          number: 192,
          open: true,
          pull_requests: [{ number: 190 }, { number: 191 }],
        },
      ],
    )}`;
    expect(await runPullRequestCli(["stack-ready", "190"], runtime)).toBe(0);
    expect(viewedPrs).toEqual(["190"]);
    expect(stdout[1]).toContain("#190");
  });

  test("covers edge cases, error paths, create UI limits/dry-run/stack abort, and stack-ready failures", async () => {
    // Argument parsing edge cases
    expect(() => parsePullRequestArgs(["create", "--title"])).toThrow(
      /Missing value/,
    );
    expect(() => parsePullRequestArgs(["create", "--bogus"])).toThrow(
      /Unknown create option/,
    );
    expect(() => parsePullRequestArgs(["create", "--mode", "bad"])).toThrow(
      /Invalid --mode/,
    );
    expect(() =>
      parsePullRequestArgs([
        "create",
        "--mode",
        "stack",
        "--layer",
        "a|b",
        "--layer",
        "c|d|e",
      ]),
    ).toThrow(/Invalid --layer/);
    expect(() =>
      parsePullRequestArgs([
        "create",
        "--mode",
        "stack",
        "--layer",
        "|b|c",
        "--layer",
        "d|e|f",
      ]),
    ).toThrow(/Branch, title, and body-file are required/);
    expect(() => parsePullRequestArgs(["update"])).toThrow(
      /requires <pr-number>/,
    );
    expect(() => parsePullRequestArgs(["stack-ready", "1", "2"])).toThrow(
      /at most one/,
    );
    expect(
      parsePullRequestArgs([
        "create",
        "--mode",
        "single",
        "--base",
        "main",
        "--title",
        "chore: x",
        "--body-file",
        "b.md",
        "--no-project",
      ]),
    ).toMatchObject({ base: "main", noProject: true });

    // Title & filter edge cases
    expect(validatePrTitle("not a conventional title").valid).toBe(false);
    expect(validatePrTitle("chore(): empty scope").valid).toBe(false);
    expect(validatePrTitle("chore(BAD): uppercase scope").valid).toBe(false);
    expect(validatePrTitle("chore: ").valid).toBe(false);
    expect(validatePrTitle("chore:   ").valid).toBe(false);
    expect(
      countCodeRabbitSelectedFiles(
        ["apps/cli/src/a.ts", "docs/b.md"],
        ["apps/**", "!**/b.md"],
      ),
    ).toBe(1);
    expect(extractStackPrNumbers("[]")).toEqual([]);
    expect(extractStackPrNumbers('{"branches": "bad"}')).toEqual([]);
    expect(extractStackPrNumbers("{}")).toEqual([]);
    expect(extractStackPrNumbers('{"branches": ["bad"]}')).toEqual([]);

    // Create --dry-run with >300 files / >20k lines UI warning
    const hugeDiff = Array.from(
      { length: 305 },
      (_, i) => `100\t0\tpackages/core/src/f${i}.ts`,
    ).join("\n");
    const hugeDry = createFakeRuntime({
      files: { "b.md": "body" },
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "branch")
          return { exitCode: 0, stdout: "feat\n", stderr: "" };
        if (cmd === "git" && args[0] === "diff")
          return { exitCode: 0, stdout: hugeDiff, stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "single",
          "--title",
          "chore: huge diff",
          "--body-file",
          "b.md",
          "--dry-run",
        ],
        hugeDry.runtime,
      ),
    ).toBe(0);
    expect(
      hugeDry.stdout.some((l) => l.includes("exceeds GitHub UI limits")),
    ).toBe(true);

    // Update error paths & non-dry-run assignSelf
    const updErr = createFakeRuntime();
    expect(
      await runPullRequestCli(
        ["update", "10", "--title", "Bad"],
        updErr.runtime,
      ),
    ).toBe(1);
    expect(
      await runPullRequestCli(
        ["update", "10", "--body-file", "missing.md"],
        updErr.runtime,
      ),
    ).toBe(1);
    const updOk = createFakeRuntime({
      files: { "b.md": "hello" },
      execHandler: (cmd, args) =>
        cmd === "gh" && args[1] === "user"
          ? { exitCode: 0, stdout: "AhmedHanye\n", stderr: "" }
          : { exitCode: 0, stdout: "", stderr: "" },
    });
    expect(
      await runPullRequestCli(
        ["update", "10", "--body-file", "b.md", "--assign-self"],
        updOk.runtime,
      ),
    ).toBe(0);

    // Create single dry-run + errors
    const singleErr = createFakeRuntime();
    expect(
      await runPullRequestCli(
        ["create", "--mode", "single", "--title", "Bad", "--body-file", "b.md"],
        singleErr.runtime,
      ),
    ).toBe(1);
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "single",
          "--title",
          "chore: ok",
          "--body-file",
          "missing.md",
        ],
        singleErr.runtime,
      ),
    ).toBe(1);
    const singleDry = createFakeRuntime({ files: { "b.md": "body" } });
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "single",
          "--title",
          "chore: ok",
          "--body-file",
          "b.md",
          "--issue",
          "183",
          "--dry-run",
        ],
        singleDry.runtime,
      ),
    ).toBe(0);

    // Create stack >3 layers warning, dry-run, invalid layer, verify abort, mismatch PR count
    const stackDry = createFakeRuntime({
      files: { "1.md": "1", "2.md": "2", "3.md": "3", "4.md": "4" },
    });
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "stack",
          "--layer",
          "b1|chore: l1|1.md",
          "--layer",
          "b2|chore: l2|2.md",
          "--layer",
          "b3|chore: l3|3.md",
          "--layer",
          "b4|chore: l4|4.md",
          "--dry-run",
        ],
        stackDry.runtime,
      ),
    ).toBe(0);
    expect(stackDry.stdout.some((l) => l.includes("2-3 layers max"))).toBe(
      true,
    );
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "stack",
          "--layer",
          "b1|Bad|1.md",
          "--layer",
          "b2|chore: ok|2.md",
        ],
        stackDry.runtime,
      ),
    ).toBe(1);
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "stack",
          "--layer",
          "b1|chore: ok|missing.md",
          "--layer",
          "b2|chore: ok|2.md",
        ],
        stackDry.runtime,
      ),
    ).toBe(1);
    const stackVerifyFail = createFakeRuntime({
      files: { "1.md": "1", "2.md": "2" },
      execHandler: (cmd, args) => {
        if (
          cmd === "git" &&
          args[0] === "branch" &&
          args[1] === "--show-current"
        ) {
          return { exitCode: 0, stdout: "b2\n", stderr: "" };
        }
        return cmd === "bun" && args[1] === "verify:check"
          ? { exitCode: 1, stdout: "", stderr: "verify failed" }
          : { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "stack",
          "--layer",
          "b1|chore: l1|1.md",
          "--layer",
          "b2|chore: l2|2.md",
        ],
        stackVerifyFail.runtime,
      ),
    ).toBe(1);
    expect(
      stackVerifyFail.calls.some(
        (c) => c.cmd === "gh" && c.args[0] === "stack",
      ),
    ).toBe(false);
    const stackMismatch = createFakeRuntime({
      files: { "1.md": "1", "2.md": "2" },
      execHandler: (cmd, args) => {
        if (
          cmd === "git" &&
          args[0] === "branch" &&
          args[1] === "--show-current"
        ) {
          return { exitCode: 0, stdout: "b2\n", stderr: "" };
        }
        return cmd === "gh" && args[0] === "stack" && args[1] === "view"
          ? {
              exitCode: 0,
              stdout: JSON.stringify({ branches: [{ pr: { number: 10 } }] }),
              stderr: "",
            }
          : { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(
      await runPullRequestCli(
        [
          "create",
          "--mode",
          "stack",
          "--layer",
          "b1|chore: l1|1.md",
          "--layer",
          "b2|chore: l2|2.md",
        ],
        stackMismatch.runtime,
      ),
    ).toBe(1);
    expect(stackMismatch.stderr[0]).toContain("Expected 2 stack PRs, found 1.");

    // stack-ready failure modes: empty, collision, missing target, unapproved/failed checks
    const emptyStack = createFakeRuntime({
      execHandler: () => ({ exitCode: 0, stdout: "{}", stderr: "" }),
    });
    expect(await runPullRequestCli(["stack-ready"], emptyStack.runtime)).toBe(
      1,
    );

    const collision = createFakeRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "stack") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ branches: [{ pr: { number: 10 } }] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { number: 99, open: true, pull_requests: [{ number: 10 }] },
            { number: 50, open: true, pull_requests: [{ number: 51 }] },
          ]),
          stderr: "",
        };
      },
    });
    expect(
      await runPullRequestCli(["stack-ready", "50"], collision.runtime),
    ).toBe(1);
    expect(
      await runPullRequestCli(["stack-ready", "777"], collision.runtime),
    ).toBe(1);

    const notReady = createFakeRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "gh" && args[0] === "stack") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ branches: [{ pr: { number: 10 } }] }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "pr") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: 10,
              title: "t",
              headRefOid: "sha",
              reviewDecision: "",
              state: "OPEN",
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[1] === "graphql") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  pullRequest: {
                    reviewThreads: { nodes: [{ isResolved: false }] },
                  },
                },
              },
            }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            check_runs: [{ status: "completed", conclusion: "failure" }],
          }),
          stderr: "",
        };
      },
    });
    expect(await runPullRequestCli(["stack-ready"], notReady.runtime)).toBe(1);

    const waitMock = createFakeRuntime({
      execHandler: (_cmd, args) => {
        if (args[0] === "pr" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: 183,
              headRefOid: "aaaa1111bbbb2222",
              createdAt: "2020-01-01T00:00:00Z",
              commits: [{ committedDate: "2020-01-01T00:00:00Z" }],
              comments: [
                {
                  author: { login: "greptile-apps" },
                  body: "OK",
                  createdAt: "2020-01-01T00:05:00Z",
                },
              ],
              reviews: [],
            }),
            stderr: "",
          };
        }
        if (args.some((a) => a.includes("check-runs"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              check_runs: [
                {
                  id: 1,
                  name: "Lint",
                  app: { slug: "github-actions" },
                  status: "completed",
                  conclusion: "success",
                },
              ],
            }),
            stderr: "",
          };
        }
        if (args.some((a) => a.includes("/status"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ statuses: [] }),
            stderr: "",
          };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            data: {
              repository: { pullRequest: { reviewThreads: { nodes: [] } } },
            },
          }),
          stderr: "",
        };
      },
    });
    waitMock.runtime.now = () => Date.parse("2020-01-02T00:00:00Z");
    waitMock.runtime.sleep = async () => {};
    expect(
      await runPullRequestCli(
        ["wait", "183", "--settle", "0"],
        waitMock.runtime,
      ),
    ).toBe(0);
  });

  test("createDefaultRuntime executes commands and file helpers in temp dir", async () => {
    const tempDir = realpathSync(mkdtempSync(join(tmpdir(), "pr-cli-test-")));
    const bodyPath = join(tempDir, "pr.md");
    writeFileSync(bodyPath, "hello", "utf8");
    const stdoutSpy = spyOn(process.stdout, "write").mockImplementation(
      () => true,
    );
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation(
      () => true,
    );
    try {
      const rt = createDefaultRuntime();
      const res = await rt.exec("git", ["--version"], { cwd: tempDir });
      expect(res.exitCode).toBe(0);
      expect(rt.fileExists(bodyPath)).toBe(true);
      expect(rt.readText(bodyPath)).toBe("hello");
      const tempOut = await rt.withTempFile("pr-unit-", "content", async (p) =>
        rt.readText(p),
      );
      expect(tempOut).toBe("content");
      rt.writeStdout("out");
      rt.writeStderr("err");
      expect(stdoutSpy).toHaveBeenCalledWith("out\n");
      expect(stderrSpy).toHaveBeenCalledWith("err\n");
      expect(
        await runWorkflowCliMain(false, runPullRequestCli, () => rt),
      ).toBeUndefined();
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("runPullRequestCli context", () => {
  test("returns parallel snapshot with status, branch, commits, diff stats, open PR, stack, issue, and parent", async () => {
    const { runtime, stdout, calls } = createFakeRuntime({
      files: {
        ".coderabbit.yaml": 'reviews:\n  path_filters:\n    - "!.scratch/**"',
      },
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "status") {
          return {
            exitCode: 0,
            stdout: "M docs/contributing/issues.md\n",
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "217-refine-docs\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "log") {
          return {
            exitCode: 0,
            stdout: "abc1234 docs: update guide\n",
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "diff") {
          return {
            exitCode: 0,
            stdout:
              "12\t4\tdocs/contributing/issues.md\n3\t0\t.scratch/note.md\n",
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              {
                number: 220,
                title: "docs: refine workflow",
                state: "OPEN",
                url: "https://github.com/AhmedHanye/devtools/pull/220",
                headRefName: "217-refine-docs",
                baseRefName: "main",
              },
            ]),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "stack" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ branches: [{ pr: { number: 220 } }] }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "issue" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: 217,
              title: "Refine docs",
              state: "OPEN",
              url: "https://github.com/AhmedHanye/devtools/issues/217",
              labels: [{ name: "area:docs" }],
              assignees: [{ login: "ahmedhanye" }],
              body: "Outcome text",
              comments: [
                {
                  author: { login: "ahmedhanye" },
                  createdAt: "2026-12-19T10:00:00Z",
                  body: "Note",
                },
              ],
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "api") {
          const endpoint = args[args.length - 1] ?? "";
          if (endpoint.endsWith("/parent")) {
            return {
              exitCode: 0,
              stdout: JSON.stringify({ number: 200, title: "Parent Spec" }),
              stderr: "",
            };
          }
          return { exitCode: 0, stdout: "[]", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    expect(await runPullRequestCli(["context"], runtime)).toBe(0);
    expect(
      calls.find((c) => c.cmd === "git" && c.args[0] === "log")?.args,
    ).toEqual(["log", "--oneline", "origin/main..HEAD"]);
    expect(
      calls.find((c) => c.cmd === "gh" && c.args[0] === "stack")?.args,
    ).toEqual(["stack", "view", "--json"]);
    expect(
      calls.find(
        (c) => c.cmd === "gh" && c.args[0] === "pr" && c.args[1] === "list",
      )?.args,
    ).toEqual([
      "pr",
      "list",
      "--head",
      "217-refine-docs",
      "--state",
      "open",
      "--json",
      "number,title,state,url,headRefName,baseRefName",
    ]);
    const out = stdout.join("\n");
    expect(out).toContain("Branch: 217-refine-docs (base: origin/main)");
    expect(out).toContain("Status: dirty (1 entry)");
    expect(out).toContain("Commits (1):");
    expect(out).toContain("1 CodeRabbit-selected");
    expect(out).toContain("Open PR: #220 [OPEN] docs: refine workflow");
    expect(out).toContain("Stack PRs: #220");
    expect(out).toContain("Issue #217 [OPEN] Refine docs");
    expect(out).toContain("Parent: #200 Parent Spec");
    expect(out).toContain("Outcome text");

    stdout.length = 0;
    expect(await runPullRequestCli(["context", "--json"], runtime)).toBe(0);
    const json = JSON.parse(stdout[0] ?? "{}");
    expect(json.branch).toBe("217-refine-docs");
    expect(json.base).toBe("origin/main");
    expect(json.clean).toBe(false);
    expect(json.diff.codeRabbitSelectedFiles).toBe(1);
    expect(json.openPr.number).toBe(220);
    expect(json.stackPrNumbers).toEqual([220]);
    expect(json.issue.number).toBe(217);
    expect(json.issue.parent).toEqual({ number: 200, title: "Parent Spec" });
  });

  test("handles clean tree, no open PR, non-stack branch, no issue, and diff failure", async () => {
    const { runtime, stdout } = createFakeRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "status") {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "chore/no-issue\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "log") {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (cmd === "git" && args[0] === "diff") {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
          return { exitCode: 0, stdout: "[]", stderr: "" };
        }
        if (cmd === "gh" && args[0] === "stack") {
          return { exitCode: 2, stdout: "", stderr: "not in a stack" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    expect(
      await runPullRequestCli(["context", "--base", "origin/dev"], runtime),
    ).toBe(0);
    const out = stdout.join("\n");
    expect(out).toContain("Status: clean");
    expect(out).toContain("Commits (0):\n  (none)");
    expect(out).toContain("Open PR: none");
    expect(out).toContain("Stack PRs: none");
    expect(out).toContain("Linked issue: none");

    const { runtime: rFail, stderr } = createFakeRuntime({
      execHandler: (cmd, args) =>
        cmd === "git" && args[0] === "diff"
          ? { exitCode: 128, stdout: "", stderr: "bad ref" }
          : { exitCode: 0, stdout: "", stderr: "" },
    });
    expect(await runPullRequestCli(["context"], rFail)).toBe(1);
    expect(stderr[0]).toContain("Failed to diff");

    const hugeDiff = Array.from(
      { length: 305 },
      (_, i) => `1\t0\tpackages/core/src/f${i}.ts`,
    ).join("\n");
    const { runtime: rWarn, stdout: outWarn } = createFakeRuntime({
      files: {
        ".coderabbit.yaml": 'reviews:\n  path_filters:\n    - "!.scratch/**"',
      },
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "main\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "diff") {
          return { exitCode: 0, stdout: hugeDiff, stderr: "" };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        return { exitCode: 2, stdout: "", stderr: "" };
      },
    });
    expect(await runPullRequestCli(["context"], rWarn)).toBe(0);
    expect(
      outWarn.some((l) => l.includes("WARNING: CodeRabbit-selected files")),
    ).toBe(true);
    expect(
      outWarn.some((l) => l.includes("WARNING: Diff size (305 files")),
    ).toBe(true);

    const { runtime: rDetached, stdout: outDetached } = createFakeRuntime({
      execHandler: (cmd, args) =>
        cmd === "git" && args[0] === "branch"
          ? { exitCode: 0, stdout: "", stderr: "" }
          : { exitCode: 0, stdout: "", stderr: "" },
    });
    expect(await runPullRequestCli(["context"], rDetached)).toBe(0);
    expect(outDetached).toContain("Open PR: none");
  });

  test("returns exit code 1 when fetchIssueSnapshot reports a non-404 failure in text and --json modes", async () => {
    const { runtime, stdout, stderr } = createFakeRuntime({
      execHandler: (cmd, args) => {
        if (cmd === "git" && args[0] === "branch") {
          return { exitCode: 0, stdout: "217-refine-docs\n", stderr: "" };
        }
        if (cmd === "gh" && args[0] === "pr" && args[1] === "list") {
          return { exitCode: 0, stdout: "[]", stderr: "" };
        }
        if (cmd === "gh" && args[0] === "stack") {
          return { exitCode: 2, stdout: "", stderr: "not in a stack" };
        }
        if (cmd === "gh" && args[0] === "issue" && args[1] === "view") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: 217,
              title: "Refine docs",
              state: "OPEN",
              url: "https://github.com/AhmedHanye/devtools/issues/217",
              labels: [],
              assignees: [],
              body: "Outcome",
              comments: [],
            }),
            stderr: "",
          };
        }
        if (cmd === "gh" && args[0] === "api") {
          return { exitCode: 1, stdout: "", stderr: "HTTP 502 Bad Gateway" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });

    expect(await runPullRequestCli(["context"], runtime)).toBe(1);
    expect(stdout.join("\n")).toContain("Parent: (unavailable)");
    expect(stderr.some((l) => l.includes("502 Bad Gateway"))).toBe(true);

    stdout.length = 0;
    stderr.length = 0;
    expect(await runPullRequestCli(["context", "--json"], runtime)).toBe(1);
    const json = JSON.parse(stdout[0] ?? "{}");
    expect(json.issue.number).toBe(217);
    expect(json.issue.parentAvailable).toBe(false);
    expect(stderr.some((l) => l.includes("502 Bad Gateway"))).toBe(true);
  });
});
