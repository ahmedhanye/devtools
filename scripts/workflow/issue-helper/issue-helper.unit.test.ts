import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDefaultRuntime,
  formatIssueHelperUsage,
  parseIssueHelperArgs,
  runIssueHelperCli,
  type IssueHelperRuntime,
} from "./issue-helper";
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
  readableFiles: readonly string[] = [],
  fileContents: Record<string, string> = {},
) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const calls: RecordedCall[] = [];
  const readable = new Set(readableFiles);
  const runtime: IssueHelperRuntime = {
    exec: async (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return handler(cmd, args, opts);
    },
    writeStdout: (msg) => stdout.push(msg),
    writeStderr: (msg) => stderr.push(msg),
    homeDir: "/home/agent",
    isReadableFile: (filePath) => readable.has(filePath),
    readTextFile: (filePath) => fileContents[filePath] ?? null,
  };
  return { runtime, stdout, stderr, calls };
}

describe("parseIssueHelperArgs & formatIssueHelperUsage", () => {
  test("parses help, inspect, create, link-sub, and link-blocker commands", () => {
    expect(formatIssueHelperUsage()).toContain("bun run issue inspect");
    expect(formatIssueHelperUsage()).toContain("apply manifest JSON schema:");
    expect(formatIssueHelperUsage()).toContain("blockedBy");
    expect(parseIssueHelperArgs(["--help"]).help).toBe(true);
    expect(parseIssueHelperArgs(["inspect", "-h"]).help).toBe(true);
    expect(parseIssueHelperArgs(["inspect", "183"])).toEqual({
      command: "inspect",
      issueNumber: 183,
      help: false,
    });
    expect(
      parseIssueHelperArgs([
        "create",
        "--title",
        "Add workflow CLI",
        "--type",
        "Task",
        "--label",
        "area:tooling",
        "--label",
        "type:infra",
        "--milestone",
        "v0.2",
        "--body-file",
        "body.md",
        "--dry-run",
      ]),
    ).toEqual({
      command: "create",
      title: "Add workflow CLI",
      issueType: "Task",
      labels: ["area:tooling", "type:infra"],
      milestone: "v0.2",
      bodyFile: "body.md",
      dryRun: true,
      help: false,
    });
    expect(parseIssueHelperArgs(["link-sub", "10", "20", "--dry-run"])).toEqual(
      {
        command: "link-sub",
        parent: 10,
        child: 20,
        dryRun: true,
        help: false,
      },
    );
    expect(parseIssueHelperArgs(["link-blocker", "20", "15"])).toEqual({
      command: "link-blocker",
      issue: 20,
      blocker: 15,
      dryRun: false,
      help: false,
    });
  });

  test("rejects missing args, unknown flags/subcommands, invalid types, and prefixed titles", () => {
    expect(() => parseIssueHelperArgs([])).toThrow(/usage:/);
    expect(() => parseIssueHelperArgs(["unknown"])).toThrow(/usage:/);
    expect(() => parseIssueHelperArgs(["inspect", "abc"])).toThrow(
      "invalid issue number: abc",
    );
    expect(() => parseIssueHelperArgs(["inspect", "0"])).toThrow(
      "invalid issue number: 0",
    );
    expect(() => parseIssueHelperArgs(["inspect"])).toThrow(
      "missing issue number for inspect",
    );
    expect(() => parseIssueHelperArgs(["create", "--bogus", "x"])).toThrow(
      /usage:/,
    );
    expect(() =>
      parseIssueHelperArgs(["create", "--title", "Only title"]),
    ).toThrow(/usage:/);
    const missingCreateFlagCases: Array<[string, string[]]> = [
      [
        "omitting --type",
        [
          "create",
          "--title",
          "Valid title",
          "--label",
          "area:cli",
          "--body-file",
          "body.md",
        ],
      ],
      [
        "omitting --body-file",
        [
          "create",
          "--title",
          "Valid title",
          "--type",
          "Task",
          "--label",
          "area:cli",
        ],
      ],
      [
        "omitting --label",
        [
          "create",
          "--title",
          "Valid title",
          "--type",
          "Task",
          "--body-file",
          "body.md",
        ],
      ],
    ];
    for (const [, args] of missingCreateFlagCases) {
      expect(() => parseIssueHelperArgs(args)).toThrow(/usage:/);
    }
    expect(() =>
      parseIssueHelperArgs([
        "create",
        "--title",
        "Valid title",
        "--type",
        "Epic",
        "--label",
        "area:cli",
        "--body-file",
        "body.md",
      ]),
    ).toThrow("invalid --type: Epic");
    expect(() =>
      parseIssueHelperArgs([
        "create",
        "--title",
        "feat(cli): add thing",
        "--type",
        "Task",
        "--label",
        "area:cli",
        "--body-file",
        "body.md",
      ]),
    ).toThrow("invalid title prefix");
    expect(() => parseIssueHelperArgs(["link-sub", "10", "abc"])).toThrow(
      /usage:/,
    );
    expect(() =>
      parseIssueHelperArgs(["link-sub", "10", "20", "--extra"]),
    ).toThrow("unknown argument for link: --extra");
  });
});

describe("runIssueHelperCli inspect", () => {
  test("prints PR summary when number resolves to a pull request", async () => {
    const { runtime, stdout } = createMockRuntime((cmd, args) => {
      if (cmd === "gh" && args[0] === "pr" && args[1] === "view") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            number: 185,
            title: "feat(cli): ship feature",
            state: "OPEN",
            url: "https://github.com/AhmedHanye/devtools/pull/185",
          }),
          stderr: "",
        };
      }
      return { exitCode: 1, stdout: "", stderr: "" };
    });

    expect(await runIssueHelperCli(["inspect", "185"], runtime)).toBe(0);
    expect(stdout).toEqual([
      "PR #185 [OPEN] feat(cli): ship feature",
      "URL: https://github.com/AhmedHanye/devtools/pull/185",
    ]);
  });

  test("prints issue details, parent, sub-issues, open blockers, body, and comments", async () => {
    const { runtime, stdout } = createMockRuntime((cmd, args) => {
      if (cmd === "gh" && args[0] === "pr") {
        return { exitCode: 1, stdout: "", stderr: "not a PR" };
      }
      if (cmd === "gh" && args[0] === "issue" && args[1] === "view") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            number: 183,
            title: "Improve workflow",
            state: "OPEN",
            url: "https://github.com/AhmedHanye/devtools/issues/183",
            labels: [{ name: "area:tooling" }, { name: "type:infra" }],
            assignees: [{ login: "ahmedhanye" }],
            body: "### Problem\nNeeds faster reads.",
            comments: [
              {
                author: { login: "ahmedhanye" },
                createdAt: "2026-12-19T12:00:00Z",
                body: "First note\nSecond line",
              },
              {
                body: "Anonymous note",
              },
            ],
          }),
          stderr: "",
        };
      }
      if (cmd === "gh" && args[0] === "api") {
        const pathArg = args[args.length - 1] ?? "";
        if (pathArg.endsWith("/parent")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ number: 180, title: "Parent Spec" }),
            stderr: "",
          };
        }
        if (pathArg.endsWith("/sub_issues")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              { bad: true },
              { number: 184, state: "open", title: "Sub A" },
            ]),
            stderr: "",
          };
        }
        if (pathArg.endsWith("/dependencies/blocked_by")) {
          return {
            exitCode: 0,
            stdout: `${JSON.stringify({ number: 181, state: "open", title: "Blocker 1" })}\n${JSON.stringify({ number: 182, state: "closed", title: "Closed Blocker" })}\n`,
            stderr: "",
          };
        }
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    expect(await runIssueHelperCli(["inspect", "183"], runtime)).toBe(0);
    expect(stdout).toEqual([
      "Issue #183 [OPEN] Improve workflow",
      "URL: https://github.com/AhmedHanye/devtools/issues/183",
      "Labels: area:tooling, type:infra",
      "Assignees: ahmedhanye",
      "Parent: #180 Parent Spec",
      "Sub-issues:\n  - #184 [open] Sub A",
      "Open blockers:\n  - #181 Blocker 1",
      "Body:\n### Problem\nNeeds faster reads.",
      "Comments (2):\n  - @ahmedhanye (2026-12-19T12:00:00Z):\n    First note\n    Second line\n  - @unknown ():\n    Anonymous note",
    ]);
  });

  test("handles 404 parent, empty lists, API unavailability, and bad issue JSON", async () => {
    const { runtime: r404, stdout: out404 } = createMockRuntime(
      (_cmd, args) => {
        if (args[0] === "pr") return { exitCode: 1, stdout: "", stderr: "" };
        if (args[0] === "issue") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: 183,
              title: "Solo",
              state: "OPEN",
              url: "https://github.com/AhmedHanye/devtools/issues/183",
              labels: [],
              assignees: [],
            }),
            stderr: "",
          };
        }
        const pathArg = args[args.length - 1] ?? "";
        if (pathArg.endsWith("/parent")) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "gh: Not Found (HTTP 404)",
          };
        }
        return { exitCode: 0, stdout: "[]", stderr: "" };
      },
    );

    expect(await runIssueHelperCli(["inspect", "183"], r404)).toBe(0);
    expect(out404).toContain("Parent: none");
    expect(out404).toContain("Sub-issues:\n  (none)");
    expect(out404).toContain("Open blockers:\n  (none)");

    const { runtime: rEmptyParent, stdout: outEmptyParent } = createMockRuntime(
      (_cmd, args) => {
        if (args[0] === "pr") return { exitCode: 1, stdout: "", stderr: "" };
        if (args[0] === "issue") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: 183,
              title: "Solo",
              state: "OPEN",
              url: "https://github.com/AhmedHanye/devtools/issues/183",
              labels: [],
              assignees: [],
            }),
            stderr: "",
          };
        }
        const pathArg = args[args.length - 1] ?? "";
        if (pathArg.endsWith("/parent")) {
          return { exitCode: 0, stdout: "{}", stderr: "" };
        }
        return { exitCode: 0, stdout: "[]", stderr: "" };
      },
    );
    expect(await runIssueHelperCli(["inspect", "183"], rEmptyParent)).toBe(0);
    expect(outEmptyParent).toContain("Parent: none");

    const {
      runtime: rFail,
      stdout: outFail,
      stderr: errFail,
    } = createMockRuntime((_cmd, args) => {
      if (args[0] === "pr") return { exitCode: 1, stdout: "", stderr: "" };
      if (args[0] === "issue") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            number: 183,
            title: "Solo",
            state: "OPEN",
            url: "https://github.com/AhmedHanye/devtools/issues/183",
            labels: [],
            assignees: [],
          }),
          stderr: "",
        };
      }
      return { exitCode: 1, stdout: "", stderr: "502 Bad Gateway" };
    });
    expect(await runIssueHelperCli(["inspect", "183"], rFail)).toBe(1);
    expect(outFail).toContain("Parent: (unavailable)");
    expect(outFail).toContain("Sub-issues:\n  (unavailable)");
    expect(outFail).toContain("Open blockers:\n  (unavailable)");
    expect(errFail).toContain("502 Bad Gateway");

    const { runtime: rBadShape, stderr: errBadShape } = createMockRuntime(
      (_cmd, args) => {
        if (args[0] === "pr") return { exitCode: 1, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "{}", stderr: "" };
      },
    );
    expect(await runIssueHelperCli(["inspect", "183"], rBadShape)).toBe(1);
    expect(errBadShape.join("\n")).toContain("Unexpected JSON shape");
  });
});

describe("runIssueHelperCli create, link-sub, and link-blocker", () => {
  test("create handles unreadable body file, --dry-run, success, and PATCH failure", async () => {
    const { runtime: rMissing, stderr: errMissing } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(
      await runIssueHelperCli(
        [
          "create",
          "--title",
          "New task",
          "--type",
          "Task",
          "--label",
          "area:tooling",
          "--body-file",
          "missing.md",
        ],
        rMissing,
      ),
    ).toBe(1);
    expect(errMissing[0]).toContain("unreadable body file: missing.md");

    const {
      runtime: rDry,
      stdout: outDry,
      calls: dryCalls,
    } = createMockRuntime(
      (_cmd, args) => {
        if (args.some((a) => a.includes("/milestones"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([{ number: 1, title: "v1" }]),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      ["body.md"],
    );
    expect(
      await runIssueHelperCli(
        [
          "create",
          "--title",
          "New task",
          "--type",
          "Feature",
          "--label",
          "type:spec",
          "--milestone",
          "v1",
          "--body-file",
          "body.md",
          "--dry-run",
        ],
        rDry,
      ),
    ).toBe(0);
    expect(dryCalls.some((c) => c.args[0] === "issue")).toBe(false);
    expect(outDry[0]).toBe("[dry-run] milestone: #1");
    expect(outDry[1]).toContain("[dry-run] gh issue create");
    expect(outDry[2]).toContain("-f type=Feature");

    outDry.length = 0;
    expect(
      await runIssueHelperCli(
        [
          "create",
          "--title",
          "New task",
          "--type",
          "Feature",
          "--label",
          "type:spec",
          "--milestone",
          "none",
          "--body-file",
          "body.md",
          "--dry-run",
        ],
        rDry,
      ),
    ).toBe(0);
    expect(outDry[0]).toBe("[dry-run] milestone: none (cleared)");
    expect(outDry[1]).not.toContain("--milestone");

    outDry.length = 0;
    expect(
      await runIssueHelperCli(
        [
          "create",
          "--title",
          "New task",
          "--type",
          "Feature",
          "--label",
          "type:spec",
          "--milestone",
          "7",
          "--body-file",
          "body.md",
          "--dry-run",
        ],
        rDry,
      ),
    ).toBe(0);
    expect(outDry[0]).toBe("[dry-run] milestone: #7");
    expect(outDry[1]).toContain("--milestone 7");

    const { runtime: rBadCreateMs, stderr: errBadCreateMs } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "[]", stderr: "" }),
      ["body.md"],
    );
    expect(
      await runIssueHelperCli(
        [
          "create",
          "--title",
          "New task",
          "--type",
          "Feature",
          "--label",
          "type:spec",
          "--milestone",
          "Does Not Exist",
          "--body-file",
          "body.md",
          "--dry-run",
        ],
        rBadCreateMs,
      ),
    ).toBe(1);
    expect(errBadCreateMs[0]).toContain("milestone not found: Does Not Exist");

    const { runtime: rOk, stdout: outOk } = createMockRuntime(
      (_cmd, args) => {
        if (args[0] === "issue" && args[1] === "create") {
          return {
            exitCode: 0,
            stdout: "https://github.com/AhmedHanye/devtools/issues/199\n",
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      ["body.md"],
    );
    expect(
      await runIssueHelperCli(
        [
          "create",
          "--title",
          "New task",
          "--type",
          "Bug",
          "--label",
          "type:bug",
          "--body-file",
          "body.md",
        ],
        rOk,
      ),
    ).toBe(0);
    expect(outOk).toEqual([
      "Created #199: https://github.com/AhmedHanye/devtools/issues/199",
      "Set type=Bug on #199",
    ]);

    const { runtime: rPatchFail, stderr: errPatchFail } = createMockRuntime(
      (_cmd, args) => {
        if (args[0] === "issue" && args[1] === "create") {
          return {
            exitCode: 0,
            stdout: "https://github.com/AhmedHanye/devtools/issues/200\n",
            stderr: "",
          };
        }
        return { exitCode: 1, stdout: "", stderr: "forbidden" };
      },
      ["body.md"],
    );
    expect(
      await runIssueHelperCli(
        [
          "create",
          "--title",
          "New task",
          "--type",
          "Task",
          "--label",
          "type:infra",
          "--body-file",
          "body.md",
        ],
        rPatchFail,
      ),
    ).toBe(1);
    expect(errPatchFail[0]).toContain("do not re-run create");
  });

  test("link-sub and link-blocker handle --dry-run and live linking", async () => {
    const { runtime: rDry, stdout: outDry } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(
      await runIssueHelperCli(["link-sub", "10", "20", "--dry-run"], rDry),
    ).toBe(0);
    expect(outDry[0]).toContain("sub_issues");

    expect(
      await runIssueHelperCli(["link-blocker", "20", "15", "--dry-run"], rDry),
    ).toBe(0);
    expect(outDry[1]).toContain("dependencies/blocked_by");

    const {
      runtime: rLive,
      stdout: outLive,
      calls,
    } = createMockRuntime((_cmd, args) => {
      if (args.includes("--jq")) {
        return { exitCode: 0, stdout: "987654\n", stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });
    expect(await runIssueHelperCli(["link-sub", "10", "20"], rLive)).toBe(0);
    expect(outLive[0]).toBe("Linked #20 as sub-issue of #10");
    expect(await runIssueHelperCli(["link-blocker", "20", "15"], rLive)).toBe(
      0,
    );
    expect(outLive[1]).toBe("Linked #20 as blocked by #15");
    expect(calls).toHaveLength(4);
  });

  test("createDefaultRuntime checks file readability and reads text files in an isolated temp dir", () => {
    const dir = mkdtempSync(join(tmpdir(), "issue-helper-test-"));
    try {
      const filePath = join(dir, "body.md");
      writeFileSync(filePath, "hello\n", "utf8");
      const rt = createDefaultRuntime();
      expect(rt.isReadableFile(filePath)).toBe(true);
      expect(rt.isReadableFile(join(dir, "missing.md"))).toBe(false);
      expect(rt.readTextFile(filePath)).toBe("hello\n");
      expect(rt.readTextFile(join(dir, "missing.md"))).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("parseIssueHelperArgs for meta, edit, comment, close, and apply", () => {
  test("parses valid meta, edit, comment, close, and apply invocations", () => {
    expect(parseIssueHelperArgs(["meta"])).toEqual({
      command: "meta",
      json: false,
      help: false,
    });
    expect(parseIssueHelperArgs(["meta", "--json"])).toEqual({
      command: "meta",
      json: true,
      help: false,
    });
    expect(
      parseIssueHelperArgs([
        "edit",
        "42",
        "--title",
        "Updated title",
        "--body-file",
        "body.md",
        "--add-label",
        "area:cli",
        "--remove-label",
        "area:docs",
        "--milestone",
        "v0.2",
        "--dry-run",
      ]),
    ).toEqual({
      command: "edit",
      issueNumber: 42,
      title: "Updated title",
      bodyFile: "body.md",
      addLabels: ["area:cli"],
      removeLabels: ["area:docs"],
      milestone: "v0.2",
      dryRun: true,
      help: false,
    });
    expect(
      parseIssueHelperArgs(["comment", "42", "--body", "Status update"]),
    ).toEqual({
      command: "comment",
      issueNumber: 42,
      body: "Status update",
      bodyFile: "",
      dryRun: false,
      help: false,
    });
    expect(
      parseIssueHelperArgs([
        "comment",
        "42",
        "--body-file",
        "note.md",
        "--dry-run",
      ]),
    ).toEqual({
      command: "comment",
      issueNumber: 42,
      body: "",
      bodyFile: "note.md",
      dryRun: true,
      help: false,
    });
    expect(parseIssueHelperArgs(["close", "42"])).toEqual({
      command: "close",
      issueNumber: 42,
      reason: "completed",
      comment: "",
      commentFile: "",
      dryRun: false,
      help: false,
    });
    expect(
      parseIssueHelperArgs([
        "close",
        "42",
        "--reason",
        "not_planned",
        "--comment",
        "Superseded by #50",
        "--dry-run",
      ]),
    ).toEqual({
      command: "close",
      issueNumber: 42,
      reason: "not_planned",
      comment: "Superseded by #50",
      commentFile: "",
      dryRun: true,
      help: false,
    });
    expect(
      parseIssueHelperArgs(["apply", "manifest.json", "--dry-run"]),
    ).toEqual({
      command: "apply",
      manifestFile: "manifest.json",
      dryRun: true,
      help: false,
    });
  });

  test("rejects invalid meta, edit, comment, close, and apply invocations", () => {
    expect(() => parseIssueHelperArgs(["meta", "--bad"])).toThrow(
      "unknown argument for meta: --bad",
    );
    expect(() => parseIssueHelperArgs(["edit", "abc"])).toThrow(
      "invalid issue number: abc",
    );
    expect(() => parseIssueHelperArgs(["edit", "42"])).toThrow(
      "edit requires at least one mutation flag",
    );
    expect(() => parseIssueHelperArgs(["edit", "42", "--title"])).toThrow(
      "missing value for --title",
    );
    expect(() => parseIssueHelperArgs(["edit", "42", "--title", ""])).toThrow(
      "invalid --title: must be non-empty",
    );
    expect(() =>
      parseIssueHelperArgs(["edit", "42", "--title", "   "]),
    ).toThrow("invalid --title: must be non-empty");
    expect(() =>
      parseIssueHelperArgs(["edit", "42", "--title", "feat: bad"]),
    ).toThrow("invalid title prefix");
    expect(() => parseIssueHelperArgs(["edit", "42", "--bogus"])).toThrow(
      "unknown flag for edit: --bogus",
    );
    expect(() => parseIssueHelperArgs(["comment", "42"])).toThrow(
      "comment requires --body or --body-file",
    );
    expect(() => parseIssueHelperArgs(["comment", "42", "--extra"])).toThrow(
      "unknown argument for comment: --extra",
    );
    expect(() =>
      parseIssueHelperArgs([
        "comment",
        "42",
        "--body",
        "a",
        "--body-file",
        "b.md",
      ]),
    ).toThrow("cannot pass both");
    expect(() => parseIssueHelperArgs(["comment", "42", "--body", ""])).toThrow(
      "invalid --body: must be non-empty",
    );
    expect(() =>
      parseIssueHelperArgs(["comment", "42", "--body", "   "]),
    ).toThrow("invalid --body: must be non-empty");
    expect(() =>
      parseIssueHelperArgs(["close", "42", "--comment", ""]),
    ).toThrow("invalid --comment: must be non-empty");
    expect(() =>
      parseIssueHelperArgs(["close", "42", "--comment", "   "]),
    ).toThrow("invalid --comment: must be non-empty");
    expect(() =>
      parseIssueHelperArgs(["close", "42", "--reason", "invalid"]),
    ).toThrow("invalid --reason");
    expect(() =>
      parseIssueHelperArgs([
        "close",
        "42",
        "--comment",
        "a",
        "--comment-file",
        "b.md",
      ]),
    ).toThrow("cannot pass both");
    expect(() => parseIssueHelperArgs(["apply"])).toThrow(
      "missing or invalid manifest path: (missing)",
    );
    expect(() => parseIssueHelperArgs(["apply", "a.json", "--bogus"])).toThrow(
      "unknown argument for apply: --bogus",
    );
    expect(() => parseIssueHelperArgs(["edit"])).toThrow(
      "invalid issue number: (missing)",
    );
  });
});

describe("runIssueHelperCli meta, edit, comment, close, and apply", () => {
  test("meta outputs live labels and open milestones in text and --json", async () => {
    const { runtime, stdout } = createMockRuntime((_cmd, args) => {
      const endpoint = args[args.length - 1] ?? "";
      if (endpoint.includes("/labels")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            { name: "area:cli", color: "BFDADC", description: "CLI work" },
          ]),
          stderr: "",
        };
      }
      if (endpoint.includes("/milestones")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([
            {
              number: 2,
              title: "Image Compression",
              state: "open",
              due_on: "2027-01-15T00:00:00Z",
              description: "Compress images",
            },
          ]),
          stderr: "",
        };
      }
      return { exitCode: 1, stdout: "", stderr: "unexpected" };
    });

    expect(await runIssueHelperCli(["meta"], runtime)).toBe(0);
    expect(stdout).toEqual([
      "Labels (1):\n  - area:cli: CLI work",
      "Open milestones (1):\n  - #2 Image Compression (due 2027-01-15T00:00:00Z)",
    ]);

    stdout.length = 0;
    expect(await runIssueHelperCli(["meta", "--json"], runtime)).toBe(0);
    const parsed = JSON.parse(stdout[0] ?? "{}");
    expect(parsed).toEqual({
      labels: [{ name: "area:cli", color: "BFDADC", description: "CLI work" }],
      milestones: [
        {
          number: 2,
          title: "Image Compression",
          state: "open",
          dueOn: "2027-01-15T00:00:00Z",
          description: "Compress images",
        },
      ],
    });
  });

  test("edit supports --dry-run, REST PATCH, milestone resolution/clearing, and add/remove labels", async () => {
    const {
      runtime: rDry,
      stdout: outDry,
      calls: dryCalls,
    } = createMockRuntime(
      (_cmd, args) => {
        if (args.some((a) => a.includes("/milestones"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([{ number: 2, title: "Image Compression" }]),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      ["body.md"],
    );
    expect(
      await runIssueHelperCli(
        [
          "edit",
          "42",
          "--title",
          "Clean title",
          "--body-file",
          "body.md",
          "--milestone",
          "Image Compression",
          "--add-label",
          "area:tooling",
          "--remove-label",
          "type:bug",
          "--dry-run",
        ],
        rDry,
      ),
    ).toBe(0);
    expect(
      dryCalls.some(
        (c) =>
          c.args.includes("PATCH") ||
          c.args.includes("POST") ||
          c.args.includes("DELETE"),
      ),
    ).toBe(false);
    expect(outDry.join("\n")).toContain("[dry-run] gh api --method PATCH");
    expect(outDry.join("\n")).toContain("-F milestone=2");
    expect(outDry.join("\n")).toContain(
      "POST repos/{owner}/{repo}/issues/42/labels",
    );
    expect(outDry.join("\n")).toContain(
      "DELETE repos/{owner}/{repo}/issues/42/labels/type%3Abug",
    );

    outDry.length = 0;
    expect(
      await runIssueHelperCli(
        ["edit", "42", "--milestone", "none", "--dry-run"],
        rDry,
      ),
    ).toBe(0);
    expect(outDry[0]).toContain("-F milestone=null");

    outDry.length = 0;
    expect(
      await runIssueHelperCli(
        ["edit", "42", "--milestone", "9", "--dry-run"],
        rDry,
      ),
    ).toBe(0);
    expect(outDry[0]).toContain("-F milestone=9");

    const { runtime: rUnknownDryMs, stderr: errUnknownDryMs } =
      createMockRuntime(() => ({ exitCode: 0, stdout: "[]", stderr: "" }));
    expect(
      await runIssueHelperCli(
        ["edit", "42", "--milestone", "Does Not Exist", "--dry-run"],
        rUnknownDryMs,
      ),
    ).toBe(1);
    expect(errUnknownDryMs[0]).toContain("milestone not found: Does Not Exist");

    const {
      runtime: rLive,
      stdout: outLive,
      calls: liveCalls,
    } = createMockRuntime(
      (_cmd, args) => {
        if (args.some((a) => a.includes("/milestones"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([{ number: 2, title: "Image Compression" }]),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "{}", stderr: "" };
      },
      ["body.md"],
    );

    expect(
      await runIssueHelperCli(
        [
          "edit",
          "42",
          "--title",
          "Clean title",
          "--body-file",
          "body.md",
          "--milestone",
          "Image Compression",
          "--add-label",
          "area:tooling",
          "--remove-label",
          "type:bug",
        ],
        rLive,
      ),
    ).toBe(0);
    expect(outLive.join("\n")).toContain("Updated #42");
    expect(
      liveCalls.some(
        (c) =>
          c.args.includes("PATCH") &&
          c.args.includes("repos/{owner}/{repo}/issues/42") &&
          c.args.includes("milestone=2") &&
          c.args.includes("title=Clean title") &&
          c.args.includes("body=@body.md"),
      ),
    ).toBe(true);
    expect(
      liveCalls.some(
        (c) =>
          c.args.includes("POST") &&
          c.args.includes("repos/{owner}/{repo}/issues/42/labels") &&
          c.args.includes("labels[]=area:tooling"),
      ),
    ).toBe(true);
    expect(
      liveCalls.some(
        (c) =>
          c.args.includes("DELETE") &&
          c.args.includes("repos/{owner}/{repo}/issues/42/labels/type%3Abug"),
      ),
    ).toBe(true);

    const { runtime: rClear, calls: clearCalls } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "{}",
      stderr: "",
    }));
    expect(
      await runIssueHelperCli(["edit", "42", "--milestone", "none"], rClear),
    ).toBe(0);
    expect(clearCalls[0]?.args).toContain("milestone=null");

    const { runtime: rUnreadable, stderr: errUnreadable } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "", stderr: "" }),
    );
    expect(
      await runIssueHelperCli(
        ["edit", "42", "--body-file", "missing.md"],
        rUnreadable,
      ),
    ).toBe(1);
    expect(errUnreadable[0]).toContain("unreadable body file: missing.md");
  });

  test("comment and close support inline text, files, reason, and --dry-run", async () => {
    const { runtime, stdout, calls } = createMockRuntime(
      (_cmd, args) => {
        if (args.some((a) => a.endsWith("/comments"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              html_url:
                "https://github.com/AhmedHanye/devtools/issues/42#issuecomment-1",
            }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "{}", stderr: "" };
      },
      ["note.md"],
      { "note.md": "Note content\n", "empty.md": "", "ws.md": "   \n\t " },
    );

    expect(
      await runIssueHelperCli(
        ["comment", "42", "--body", "Hello", "--dry-run"],
        runtime,
      ),
    ).toBe(0);
    expect(calls).toHaveLength(0);
    expect(stdout[0]).toContain("[dry-run]");

    const { runtime: rEmptyFile, stderr: errEmptyFile } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "", stderr: "" }),
      ["empty.md", "ws.md"],
      { "empty.md": "", "ws.md": "   \n\t " },
    );
    expect(
      await runIssueHelperCli(
        ["comment", "42", "--body-file", "empty.md"],
        rEmptyFile,
      ),
    ).toBe(2);
    expect(errEmptyFile[0]).toContain("invalid body file: empty.md is empty");
    errEmptyFile.length = 0;
    expect(
      await runIssueHelperCli(
        ["comment", "42", "--body-file", "ws.md"],
        rEmptyFile,
      ),
    ).toBe(2);
    expect(errEmptyFile[0]).toContain("invalid body file: ws.md is empty");

    stdout.length = 0;
    expect(
      await runIssueHelperCli(
        ["comment", "42", "--body-file", "note.md"],
        runtime,
      ),
    ).toBe(0);
    expect(stdout[0]).toContain("issuecomment-1");
    expect(calls[0]?.args).toContain("body=@note.md");

    stdout.length = 0;
    calls.length = 0;
    expect(
      await runIssueHelperCli(
        [
          "close",
          "42",
          "--reason",
          "not_planned",
          "--comment",
          "Invalid premise",
          "--dry-run",
        ],
        runtime,
      ),
    ).toBe(0);
    expect(calls).toHaveLength(0);
    expect(stdout.join("\n")).toContain("state_reason=not_planned");

    stdout.length = 0;
    expect(
      await runIssueHelperCli(
        ["close", "42", "--reason", "not_planned", "--comment-file", "note.md"],
        runtime,
      ),
    ).toBe(0);
    expect(calls[0]?.args).toContain("repos/{owner}/{repo}/issues/42/comments");
    expect(calls[1]?.args).toContain("state=closed");
    expect(calls[1]?.args).toContain("state_reason=not_planned");
    expect(stdout.join("\n")).toContain("Closed #42 (reason=not_planned)");
  });

  test("apply creates Specs before child Tickets and links sub_issues and blocked_by", async () => {
    const manifest = JSON.stringify({
      issues: [
        {
          key: "ticket-b",
          title: "Second slice",
          type: "Task",
          labels: ["area:cli", "type:feat"],
          body: "### Expected outcome\nB done.",
          parent: "spec-1",
          blockedBy: ["ticket-a", 10],
        },
        {
          key: "spec-1",
          title: "Parent capability",
          type: "Feature",
          labels: ["type:spec"],
          milestone: "Image Compression",
          bodyFile: "spec.md",
        },
        {
          key: "ticket-a",
          title: "First slice",
          type: "Task",
          labels: ["area:cli", "type:feat"],
          body: "### Expected outcome\nA done.",
          parent: "spec-1",
        },
      ],
    });

    const createdTitles: string[] = [];
    let nextNum = 300;
    const { runtime, stdout, calls } = createMockRuntime(
      (_cmd, args) => {
        if (args.some((a) => a.includes("/milestones"))) {
          return {
            exitCode: 0,
            stdout: JSON.stringify([{ number: 2, title: "Image Compression" }]),
            stderr: "",
          };
        }
        if (
          args[0] === "api" &&
          args.includes("POST") &&
          args.includes("repos/{owner}/{repo}/issues")
        ) {
          const titleArg = args.find((a) => a.startsWith("title=")) ?? "";
          createdTitles.push(titleArg.replace(/^title=/, ""));
          const num = nextNum++;
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              number: num,
              id: 1000 + num,
              html_url: `https://github.com/AhmedHanye/devtools/issues/${num}`,
            }),
            stderr: "",
          };
        }
        if (args.includes("--jq") && args.includes(".id")) {
          return { exitCode: 0, stdout: "999\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "{}", stderr: "" };
      },
      ["spec.md"],
      { "manifest.json": manifest },
    );

    expect(
      await runIssueHelperCli(["apply", "manifest.json", "--dry-run"], runtime),
    ).toBe(0);
    expect(calls).toHaveLength(0);
    const dryLines = stdout.join("\n");
    expect(dryLines.indexOf("Parent capability")).toBeLessThan(
      dryLines.indexOf("Second slice"),
    );
    expect(dryLines).toContain("sub_issues");
    expect(dryLines).toContain("blocked_by");

    stdout.length = 0;
    expect(await runIssueHelperCli(["apply", "manifest.json"], runtime)).toBe(
      0,
    );
    expect(createdTitles).toEqual([
      "Parent capability",
      "Second slice",
      "First slice",
    ]);
    expect(stdout.join("\n")).toContain("#300");
    expect(stdout.join("\n")).toContain("#301");
    expect(stdout.join("\n")).toContain("#302");
    expect(
      calls.some(
        (c) =>
          c.args.includes("repos/{owner}/{repo}/issues/300/sub_issues") &&
          c.args.includes("sub_issue_id=1301"),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.args.includes(
            "repos/{owner}/{repo}/issues/301/dependencies/blocked_by",
          ) && c.args.includes("issue_id=1302"),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.args.includes(
            "repos/{owner}/{repo}/issues/301/dependencies/blocked_by",
          ) && c.args.includes("issue_id=999"),
      ),
    ).toBe(true);
  });

  test("apply rejects unreadable manifests, duplicate keys, and unknown references", async () => {
    const { runtime: rMissing, stderr: errMissing } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(await runIssueHelperCli(["apply", "missing.json"], rMissing)).toBe(
      1,
    );
    expect(errMissing[0]).toContain("unreadable manifest");

    const dupManifest = JSON.stringify({
      issues: [
        {
          key: "a",
          title: "One",
          type: "Task",
          labels: ["type:infra"],
          body: "x",
        },
        {
          key: "a",
          title: "Two",
          type: "Task",
          labels: ["type:infra"],
          body: "y",
        },
      ],
    });
    const { runtime: rDup, stderr: errDup } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "", stderr: "" }),
      [],
      { "dup.json": dupManifest },
    );
    expect(await runIssueHelperCli(["apply", "dup.json"], rDup)).toBe(1);
    expect(errDup[0]).toContain("duplicate key");

    const badRefManifest = JSON.stringify({
      issues: [
        {
          title: "Child",
          type: "Task",
          labels: ["type:infra"],
          body: "x",
          parent: "nonexistent",
        },
      ],
    });
    const { runtime: rBadRef, stderr: errBadRef } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "", stderr: "" }),
      [],
      { "bad.json": badRefManifest },
    );
    expect(await runIssueHelperCli(["apply", "bad.json"], rBadRef)).toBe(1);
    expect(errBadRef[0]).toContain("unknown parent key");
  });

  test("covers edge cases for close, meta, milestone lookup, comment, and manifest validation", async () => {
    expect(() => parseIssueHelperArgs(["close", "42", "--bogus"])).toThrow(
      "unknown flag for close: --bogus",
    );
    expect(() => parseIssueHelperArgs(["inspect", "1", "2"])).toThrow(
      "unexpected arguments for inspect: 2",
    );

    const { runtime: rBadMeta } = createMockRuntime((_cmd, args) => {
      const endpoint = args[args.length - 1] ?? "";
      if (endpoint.includes("/labels")) {
        return {
          exitCode: 0,
          stdout: JSON.stringify([{ bad: true }]),
          stderr: "",
        };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify([{ bad: true }]),
        stderr: "",
      };
    });
    expect(await runIssueHelperCli(["meta"], rBadMeta)).toBe(0);

    const { runtime: rBadMs, stderr: errBadMs } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "[]",
      stderr: "",
    }));
    expect(
      await runIssueHelperCli(["edit", "42", "--milestone", "Missing"], rBadMs),
    ).toBe(1);
    expect(errBadMs[0]).toContain("milestone not found: Missing");

    const { runtime: rUnreadableComment, stderr: errUnreadableComment } =
      createMockRuntime(() => ({ exitCode: 0, stdout: "", stderr: "" }));
    expect(
      await runIssueHelperCli(
        ["comment", "42", "--body-file", "missing.md"],
        rUnreadableComment,
      ),
    ).toBe(1);
    expect(errUnreadableComment[0]).toContain("unreadable body file");

    const { runtime: rPlainComment, stdout: outPlainComment } =
      createMockRuntime(() => ({ exitCode: 0, stdout: "{}", stderr: "" }));
    expect(
      await runIssueHelperCli(["comment", "42", "--body", "hi"], rPlainComment),
    ).toBe(0);
    expect(outPlainComment[0]).toBe("Commented on #42");

    const { runtime: rBadCloseComment } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(
      await runIssueHelperCli(
        ["close", "42", "--comment-file", "missing.md"],
        rBadCloseComment,
      ),
    ).toBe(1);

    const manifestCases: Array<[string, string]> = [
      [JSON.stringify({ issues: [] }), "non-empty issues array"],
      [JSON.stringify([]), "non-empty issues array"],
      [JSON.stringify({ specs: [] }), "unrecognized field(s) specs"],
      [JSON.stringify({ issues: [null] }), "invalid manifest entry at index 0"],
      [
        JSON.stringify({
          issues: [
            {
              title: "X",
              type: "Task",
              labels: ["type:infra"],
              body: "ok",
              blocked_by: [1],
            },
          ],
        }),
        "unrecognized field(s) blocked_by",
      ],
      [
        JSON.stringify({ issues: [{ title: "", type: "Task" }] }),
        "title and valid type are required",
      ],
      [
        JSON.stringify({ issues: [{ title: "X", type: "Task" }] }),
        "labels must be a non-empty array of non-empty strings",
      ],
      [
        JSON.stringify({
          issues: [
            {
              title: "X",
              type: "Task",
              labels: ["area:tooling", 123],
              body: "ok",
            },
          ],
        }),
        "labels must be a non-empty array of non-empty strings",
      ],
      [
        JSON.stringify({
          issues: [
            {
              title: "X",
              type: "Task",
              labels: ["area:tooling", ""],
              body: "ok",
            },
          ],
        }),
        "labels must be a non-empty array of non-empty strings",
      ],
      [
        JSON.stringify({
          issues: [
            {
              title: "X",
              type: "Task",
              labels: "area:tooling",
              body: "ok",
            },
          ],
        }),
        "labels must be a non-empty array of non-empty strings",
      ],
      [
        JSON.stringify({
          issues: [
            {
              title: "X",
              type: "Task",
              labels: ["type:infra"],
              body: "ok",
              blockedBy: "not-an-array",
            },
          ],
        }),
        "blockedBy must be an array",
      ],
      [
        JSON.stringify({
          issues: [{ title: "X", type: "Task", labels: ["type:infra"] }],
        }),
        "exactly one of body or bodyFile",
      ],
      [
        JSON.stringify({
          issues: [
            {
              title: "X",
              type: "Task",
              labels: ["type:infra"],
              bodyFile: "missing.md",
            },
          ],
        }),
        "unreadable body file",
      ],
      [
        JSON.stringify({
          issues: [
            {
              title: "X",
              type: "Task",
              labels: ["type:infra"],
              body: "ok",
              parent: 0,
            },
          ],
        }),
        "invalid manifest parent",
      ],
      [
        JSON.stringify({
          issues: [
            {
              title: "X",
              type: "Task",
              labels: ["type:infra"],
              body: "ok",
              blockedBy: ["ghost"],
            },
          ],
        }),
        "unknown blockedBy key",
      ],
    ];
    for (const [json, expected] of manifestCases) {
      const { runtime: rCase, stderr: errCase } = createMockRuntime(
        () => ({ exitCode: 0, stdout: "", stderr: "" }),
        [],
        { "case.json": json },
      );
      expect(await runIssueHelperCli(["apply", "case.json"], rCase)).toBe(1);
      expect(errCase[0]).toContain(expected);
    }

    const { runtime: rBadCreateResp, stderr: errBadCreateResp } =
      createMockRuntime(() => ({ exitCode: 0, stdout: "{}", stderr: "" }), [], {
        "badresp.json": JSON.stringify({
          issues: [
            {
              title: "X",
              type: "Task",
              labels: ["type:infra"],
              body: "ok",
            },
          ],
        }),
      });
    expect(
      await runIssueHelperCli(["apply", "badresp.json"], rBadCreateResp),
    ).toBe(1);
    expect(errBadCreateResp[0]).toContain("unexpected JSON from issue create");
  });
});
