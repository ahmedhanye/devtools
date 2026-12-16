import { describe, expect, test } from "bun:test";
import {
  createBaseWorkflowRuntime,
  execGhViewJson,
  execOrThrow,
  formatErrorMessage,
  isPositiveIntString,
  parseJsonRecord,
  parseSubcommandHead,
  runWorkflowCli,
  WorkflowCommandTimeoutError,
} from "./workflow-runtime";

describe("createBaseWorkflowRuntime timeout handling", () => {
  test("returns timedOut immediately when timeoutMs <= 0", async () => {
    const runtime = createBaseWorkflowRuntime();
    const res = await runtime.exec("bun", ["-e", "console.log('hi')"], {
      timeoutMs: 0,
    });
    expect(res.timedOut).toBe(true);
    expect(res.exitCode).toBe(124);
  });

  test("kills a subprocess exceeding timeoutMs and marks timedOut", async () => {
    const runtime = createBaseWorkflowRuntime();
    const res = await runtime.exec(
      "bun",
      ["-e", "await Bun.sleep(5000); console.log('late');"],
      { timeoutMs: 80 },
    );
    expect(res.timedOut).toBe(true);
    expect(res.exitCode).toBe(124);
    expect(res.stderr).toContain("timed out");
  });

  test("execOrThrow throws WorkflowCommandTimeoutError on timeout", async () => {
    const runtime = createBaseWorkflowRuntime();
    await expect(
      execOrThrow(
        runtime,
        "bun",
        ["-e", "await Bun.sleep(5000)"],
        "Slow step",
        {
          timeoutMs: 80,
        },
      ),
    ).rejects.toBeInstanceOf(WorkflowCommandTimeoutError);
  });

  test("sets isStderrTty from injected seam and defaults when omitted", () => {
    const defaultRuntime = createBaseWorkflowRuntime();
    expect(defaultRuntime.isStderrTty).toBe(process.stderr.isTTY);

    const ttyRuntime = createBaseWorkflowRuntime({}, { isStderrTty: true });
    expect(ttyRuntime.isStderrTty).toBe(true);

    const nonTtyRuntime = createBaseWorkflowRuntime({}, { isStderrTty: false });
    expect(nonTtyRuntime.isStderrTty).toBe(false);
  });

  test("formatErrorMessage formats Error instances and non-Error values", () => {
    expect(formatErrorMessage(new Error("boom"))).toBe("boom");
    expect(formatErrorMessage("raw string")).toBe("raw string");
  });

  test("isPositiveIntString, parseSubcommandHead, parseJsonRecord, and guarded runWorkflowCli handle valid and error paths", async () => {
    expect(isPositiveIntString("1")).toBe(true);
    expect(isPositiveIntString("0")).toBe(false);
    expect(isPositiveIntString("abc")).toBe(false);
    expect(parseJsonRecord('{"ok":true}')).toEqual({ ok: true });
    expect(parseJsonRecord("[1,2]")).toBeNull();

    expect(() => parseSubcommandHead([], () => "usage")).toThrow("usage");
    expect(parseSubcommandHead(["--help"], () => "usage").help).toBe(true);
    expect(parseSubcommandHead(["list", "12"], () => "usage")).toEqual({
      cmd: "list",
      rest: ["12"],
      help: false,
    });

    const stderr: string[] = [];
    const stdout: string[] = [];
    const code = await runWorkflowCli(
      ["ok"],
      {
        writeStdout: (m) => stdout.push(m),
        writeStderr: (m) => stderr.push(m),
      },
      () => ({ help: false }),
      () => "usage",
      async () => {
        throw new Error("boom");
      },
      { catchExecutionErrors: true },
    );
    expect(code).toBe(1);
    expect(stderr).toEqual(["boom"]);

    await expect(
      execGhViewJson(
        { exec: async () => ({ exitCode: 0, stdout: "[]", stderr: "" }) },
        "pr",
        183,
        "number",
      ),
    ).rejects.toThrow("Unexpected JSON shape from gh pr view");
  });
});
