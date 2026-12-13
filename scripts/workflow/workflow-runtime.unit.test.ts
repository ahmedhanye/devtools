import { describe, expect, test } from "bun:test";
import {
  createBaseWorkflowRuntime,
  execOrThrow,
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
});
