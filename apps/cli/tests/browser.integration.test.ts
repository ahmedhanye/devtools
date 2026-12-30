import { describe, expect, test } from "bun:test";

import { createBufferOutput } from "@devtools/core/node";

import { runCli } from "../src";
import {
  runBrowserInstallCommand,
  runBrowserStatusCommand,
} from "../src/commands/browser";

describe("CLI Browser Command Integration", () => {
  test("runCli dispatches browser status with --chrome-path and --json", async () => {
    const output = createBufferOutput();
    const code = await runCli(
      [
        "bun",
        "devtools",
        "browser",
        "status",
        "--json",
        "--chrome-path",
        "/nonexistent-browser-binary",
      ],
      {
        env: { NO_COLOR: "1" },
        output,
      },
    );
    expect(code).toBe(1);
    const parsed = JSON.parse(output.stdout.join("\n")) as {
      found?: boolean;
    };
    expect(parsed.found).toBe(false);
  });

  test("default deps parameter handles omitted deps in status and install", async () => {
    expect(
      await runBrowserStatusCommand({
        chromePath: "/nonexistent-browser-binary-xyz",
      }),
    ).toBe(1);

    const ac = new AbortController();
    ac.abort(new Error("cancel"));
    expect(await runBrowserInstallCommand({ signal: ac.signal })).toBe(130);
  });
});
