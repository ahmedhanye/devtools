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
  };
  return { runtime, stdout, stderr, calls };
}

describe("parseIssueHelperArgs & formatIssueHelperUsage", () => {
  test("parses help, inspect, create, link-sub, and link-blocker commands", () => {
    expect(formatIssueHelperUsage()).toContain("bun run issue inspect");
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
    expect(() => parseIssueHelperArgs(["inspect", "abc"])).toThrow(/usage:/);
    expect(() => parseIssueHelperArgs(["create", "--bogus", "x"])).toThrow(
      /usage:/,
    );
    expect(() =>
      parseIssueHelperArgs(["create", "--title", "Only title"]),
    ).toThrow(/usage:/);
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
    ).toThrow(/usage:/);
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

  test("prints issue details, parent, sub-issues, and open blockers", async () => {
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
      () => ({ exitCode: 0, stdout: "", stderr: "" }),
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
    expect(dryCalls).toHaveLength(0);
    expect(outDry[0]).toContain("[dry-run] gh issue create");
    expect(outDry[1]).toContain("-f type=Feature");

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

  test("createDefaultRuntime checks file readability in an isolated temp dir", () => {
    const dir = mkdtempSync(join(tmpdir(), "issue-helper-test-"));
    try {
      const filePath = join(dir, "body.md");
      writeFileSync(filePath, "hello\n", "utf8");
      const rt = createDefaultRuntime();
      expect(rt.isReadableFile(filePath)).toBe(true);
      expect(rt.isReadableFile(join(dir, "missing.md"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
