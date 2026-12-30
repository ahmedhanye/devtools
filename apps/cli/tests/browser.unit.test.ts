import { describe, expect, spyOn, test } from "bun:test";
import { createBufferOutput } from "@devtools/core/node";
import { runCli } from "../src";
import {
  type BrowserInstallOptions,
  type BrowserStatusOptions,
  runBrowserInstallCommand,
  runBrowserStatusCommand,
} from "../src/commands/browser";

describe("CLI Browser Command Surface (Unit)", () => {
  test("runCli exposes browser command with install and status subcommands", async () => {
    const rootOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "browser", "--help"], {
        env: { NO_COLOR: "1" },
        output: rootOut,
      }),
    ).toBe(0);
    expect(rootOut.stdout.join("\n")).toContain("install");
    expect(rootOut.stdout.join("\n")).toContain("status");

    const statusOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "browser", "status", "--help"], {
        env: { NO_COLOR: "1" },
        output: statusOut,
      }),
    ).toBe(0);
    expect(statusOut.stdout.join("\n")).toContain("--json");
    expect(statusOut.stdout.join("\n")).toContain("--chrome-path");
    expect(statusOut.stdout.join("\n")).toContain("--path");

    const installOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "browser", "install", "--help"], {
        env: { NO_COLOR: "1" },
        output: installOut,
      }),
    ).toBe(0);
    expect(installOut.stdout.join("\n")).toContain("--path");

    for (const badPath of ["", "   "]) {
      const badOut = createBufferOutput();
      expect(
        await runCli(
          ["bun", "devtools", "browser", "install", "--path", badPath],
          {
            env: { NO_COLOR: "1" },
            output: badOut,
          },
        ),
      ).toBe(1);
      expect(badOut.stdout).toEqual([]);
      const stderr = badOut.stderr.join("\n");
      expect(stderr).toContain("ERROR");
      const expectedMessage =
        badPath === ""
          ? "Missing value for flag --path"
          : "Invalid value for flag --path";
      expect(stderr).toContain(expectedMessage);
      expect(stderr).not.toContain("Installing Chrome for Testing");
    }
  });

  test("exports runBrowserStatusCommand and runBrowserInstallCommand as async functions", () => {
    expect(typeof runBrowserStatusCommand).toBe("function");
    expect(typeof runBrowserInstallCommand).toBe("function");
  });

  test("status command exits 1 with remediation error in human mode when no browser is found", async () => {
    const output = createBufferOutput();
    const exitCode = await runBrowserStatusCommand(
      {},
      {
        output,
        getBrowserStatus: async () => ({
          found: false,
          code: "BROWSER_NOT_FOUND",
          error:
            'No Chromium-compatible browser found.\nRun "devtools browser install" to install Chrome for Testing,\nor pass "--chrome-path <path>" to specify an existing binary.',
        }),
      },
    );

    expect(exitCode).toBe(1);
    const combined = output.stderr.join("\n");
    expect(combined).toContain("No Chromium-compatible browser found.");
    expect(combined).toContain('Run "devtools browser install"');
  });

  test("forwards AbortSignal to getBrowserStatus when provided", async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    const output = createBufferOutput();
    const exitCode = await runBrowserStatusCommand(
      { json: true, signal: controller.signal },
      {
        output,
        getBrowserStatus: async (opts) => {
          capturedSignal = opts?.signal;
          return {
            found: true,
            path: "/usr/bin/chromium",
            version: "130.0.0.0",
            source: "system",
          };
        },
      },
    );
    expect(exitCode).toBe(0);
    expect(capturedSignal).toBe(controller.signal);
  });

  test("runBrowserStatusCommand isolates stdout and stderr color formatting for redirected output", async () => {
    // Case 1: Browser not found - stderr is TTY, stdout is redirected (non-TTY)
    const out1 = createBufferOutput();
    expect(
      await runBrowserStatusCommand(
        { env: { TERM: "xterm-256color" } },
        {
          output: out1,
          isStderrTTY: true,
          isStdoutTTY: false,
          getBrowserStatus: async () => ({
            found: false,
            code: "BROWSER_NOT_FOUND",
            error: "Browser not found",
          }),
        },
      ),
    ).toBe(1);
    expect(out1.stderr.join("\n").includes("\x1b[")).toBe(true);
    expect(out1.stderr.join("\n")).toContain("Browser not found");

    // Case 2: Browser not found - stderr is redirected (non-TTY), stdout is TTY
    const out2 = createBufferOutput();
    expect(
      await runBrowserStatusCommand(
        { env: { TERM: "xterm-256color" } },
        {
          output: out2,
          isStderrTTY: false,
          isStdoutTTY: true,
          getBrowserStatus: async () => ({
            found: false,
            code: "BROWSER_NOT_FOUND",
            error: "Browser not found",
          }),
        },
      ),
    ).toBe(1);
    expect(out2.stderr.join("\n").includes("\x1b[")).toBe(false);
    expect(out2.stderr.join("\n")).toContain("Browser not found");

    // Case 3: Browser found - stdout is redirected (non-TTY), stderr is TTY
    const out3 = createBufferOutput();
    expect(
      await runBrowserStatusCommand(
        { env: { TERM: "xterm-256color" } },
        {
          output: out3,
          isStderrTTY: true,
          isStdoutTTY: false,
          getBrowserStatus: async () => ({
            found: true,
            path: "/path/to/chrome",
            version: "130.0.0",
            source: "system",
          }),
        },
      ),
    ).toBe(0);
    expect(out3.stdout.join("\n").includes("\x1b[")).toBe(false);
    expect(out3.stdout.join("\n")).toContain(
      "Chromium-compatible browser found:",
    );

    // Case 4: Browser found - stdout is TTY, stderr is redirected (non-TTY)
    const out4 = createBufferOutput();
    expect(
      await runBrowserStatusCommand(
        { env: { TERM: "xterm-256color" } },
        {
          output: out4,
          isStderrTTY: false,
          isStdoutTTY: true,
          getBrowserStatus: async () => ({
            found: true,
            path: "/path/to/chrome",
            version: "130.0.0",
            source: "system",
          }),
        },
      ),
    ).toBe(0);
    expect(out4.stdout.join("\n").includes("\x1b[")).toBe(true);
    expect(out4.stdout.join("\n")).toContain(
      "Chromium-compatible browser found:",
    );
  });

  test("status command exits 1 with JSON payload in --json mode when no browser is found", async () => {
    const output = createBufferOutput();
    const exitCode = await runBrowserStatusCommand(
      { json: true },
      {
        output,
        getBrowserStatus: async () => ({
          found: false,
          code: "BROWSER_NOT_FOUND",
          error:
            'No Chromium-compatible browser found.\nRun "devtools browser install" to install Chrome for Testing,\nor pass "--chrome-path <path>" to specify an existing binary.',
        }),
      },
    );

    expect(exitCode).toBe(1);
    const parsed = JSON.parse(output.stdout.join("\n").trim());
    expect(parsed.found).toBe(false);
    expect(parsed.code).toBe("BROWSER_NOT_FOUND");
    expect(parsed.error).toContain("No Chromium-compatible browser found.");
    expect(parsed.error).toContain('Run "devtools browser install"');
  });

  test("runBrowserInstallCommand executes installer and outputs success", async () => {
    const mockInstalledPath = "/mock/cache/dir/installed-browser";
    const output = createBufferOutput();
    const stderrProgress: string[] = [];

    const exitCode = await runBrowserInstallCommand(
      { path: "/mock/cache/dir" },
      {
        output,
        isStderrTTY: false,
        writeStderr: (chunk) => stderrProgress.push(chunk),
        installBrowser: async (opts) => {
          opts?.onProgress?.(0, 0);
          opts?.onProgress?.(50, 100);
          return {
            executablePath: mockInstalledPath,
            buildId: "130.0.6723.69",
            browser: "chrome-headless-shell",
          };
        },
      },
    );

    expect(exitCode).toBe(0);
    const combinedLogs = output.stdout.join("\n");
    expect(combinedLogs).toContain("Successfully installed");
    expect(combinedLogs).toContain("chrome-headless-shell@130.0.6723.69");
    expect(combinedLogs).toContain(mockInstalledPath);
    expect(stderrProgress).toEqual([]);
  });

  test("runBrowserInstallCommand isolates stdout and stderr color formatting for redirected output", async () => {
    // Case 1: stderr is TTY, stdout is redirected (non-TTY)
    const out1 = createBufferOutput();
    expect(
      await runBrowserInstallCommand(
        { env: { TERM: "xterm-256color" } },
        {
          output: out1,
          isStderrTTY: true,
          isStdoutTTY: false,
          writeStderr: () => {},
          installBrowser: async () => ({
            executablePath: "/path/to/chrome",
            buildId: "130.0.0",
            browser: "chrome-headless-shell",
          }),
        },
      ),
    ).toBe(0);
    expect(out1.stderr.join("\n").includes("\x1b[")).toBe(true);
    expect(out1.stdout.join("\n").includes("\x1b[")).toBe(false);

    // Case 2: stderr is redirected (non-TTY), stdout is TTY
    const out2 = createBufferOutput();
    expect(
      await runBrowserInstallCommand(
        { env: { TERM: "xterm-256color" } },
        {
          output: out2,
          isStderrTTY: false,
          isStdoutTTY: true,
          writeStderr: () => {},
          installBrowser: async () => ({
            executablePath: "/path/to/chrome",
            buildId: "130.0.0",
            browser: "chrome-headless-shell",
          }),
        },
      ),
    ).toBe(0);
    expect(out2.stderr.join("\n").includes("\x1b[")).toBe(false);
    expect(out2.stdout.join("\n").includes("\x1b[")).toBe(true);
  });

  test("runBrowserInstallCommand reports download progress when isTTY is true", async () => {
    const mockInstalledPath = "/mock/cache/dir/installed-browser";
    const stderrChunks: string[] = [];

    const exitCode = await runBrowserInstallCommand(
      { path: "/mock/cache/dir" },
      {
        isTTY: true,
        writeStderr: (chunk: string) => stderrChunks.push(chunk),
        installBrowser: async (opts) => {
          opts?.onProgress?.(1, 100);
          opts?.onProgress?.(0, 100);
          opts?.onProgress?.(50, 100);
          opts?.onProgress?.(50, 100);
          opts?.onProgress?.(10, -1);
          opts?.onProgress?.(10, 0);
          opts?.onProgress?.(100, 100);
          return {
            executablePath: mockInstalledPath,
            buildId: "130.0.6723.69",
            browser: "chrome-headless-shell",
          };
        },
      },
    );

    expect(exitCode).toBe(0);
    const joined = stderrChunks.join("");
    expect(joined).toContain("Downloading chrome-headless-shell: 1%");
    expect(joined).toContain("Downloading chrome-headless-shell: 0%");
    expect(joined).toContain("Downloading chrome-headless-shell: 50%");
    expect(joined).toContain("Downloading chrome-headless-shell: 100%");
    expect(joined).not.toContain("-1000%");
    expect(joined).not.toContain("Infinity%");
    expect(joined).toContain("\n");
  });

  test("runBrowserInstallCommand logs error and returns exit code 1 on failure", async () => {
    const output = createBufferOutput();
    const exitCode = await runBrowserInstallCommand(
      { path: "/mock/cache/dir" },
      {
        output,
        installBrowser: async () => {
          throw new Error("Disk full error");
        },
      },
    );

    expect(exitCode).toBe(1);
    expect(output.stderr.join("\n")).toContain(
      "Failed to install browser: Disk full error",
    );
  });

  test("runBrowserInstallCommand error logging respects isStderrTTY color formatting", async () => {
    const outPlain = createBufferOutput();
    expect(
      await runBrowserInstallCommand(
        { env: { TERM: "xterm-256color" } },
        {
          output: outPlain,
          isStderrTTY: false,
          installBrowser: async () => {
            throw new Error("Hermetic failure");
          },
        },
      ),
    ).toBe(1);
    expect(
      outPlain.stderr.some((l) =>
        l.includes("Failed to install browser: Hermetic failure"),
      ),
    ).toBe(true);
    expect(outPlain.stderr.some((l) => l.includes("\x1b["))).toBe(false);

    const outColor = createBufferOutput();
    expect(
      await runBrowserInstallCommand(
        { env: { TERM: "xterm-256color" } },
        {
          output: outColor,
          isStderrTTY: true,
          installBrowser: async () => {
            throw new Error("Color failure");
          },
        },
      ),
    ).toBe(1);
    expect(
      outColor.stderr.some((l) =>
        l.includes("Failed to install browser: Color failure"),
      ),
    ).toBe(true);
    expect(outColor.stderr.some((l) => l.includes("\x1b["))).toBe(true);
  });

  test("runBrowserInstallCommand writes newline on failure when isTTY is true", async () => {
    const output = createBufferOutput();
    const stderrChunks: string[] = [];

    const exitCode = await runBrowserInstallCommand(
      { path: "/mock/cache/dir" },
      {
        output,
        isTTY: true,
        writeStderr: (chunk: string) => stderrChunks.push(chunk),
        installBrowser: async () => {
          throw new Error("Network timeout");
        },
      },
    );

    expect(exitCode).toBe(1);
    expect(stderrChunks).toContain("\n");
  });

  test("runBrowserInstallCommand forwards env option to installBrowser", async () => {
    type InstallDeps = NonNullable<
      Parameters<typeof runBrowserInstallCommand>[1]
    >;
    let capturedOptions: Parameters<
      NonNullable<InstallDeps["installBrowser"]>
    >[0];

    const opts: BrowserInstallOptions = {
      path: "/mock/cache/dir",
      env: { CUSTOM_VAR: "test" },
    };
    expect(
      await runBrowserInstallCommand(opts, {
        installBrowser: async (installOpts) => {
          capturedOptions = installOpts;
          return {
            executablePath: "/mock/cache/dir/chrome",
            buildId: "130.0.0",
            browser: "chrome-headless-shell",
          };
        },
      }),
    ).toBe(0);
    expect(capturedOptions?.env?.CUSTOM_VAR).toBe("test");
  });

  test("runBrowserStatusCommand forwards path option as cacheDir to getBrowserStatus", async () => {
    type StatusDeps = NonNullable<
      Parameters<typeof runBrowserStatusCommand>[1]
    >;
    let capturedOptions: Parameters<
      NonNullable<StatusDeps["getBrowserStatus"]>
    >[0];
    const output = createBufferOutput();
    const opts: BrowserStatusOptions = {
      path: "/custom/cache/dir",
      env: { DEVTOOLS_BROWSERS_DIR: "/custom/env" },
    };
    expect(
      await runBrowserStatusCommand(opts, {
        output,
        getBrowserStatus: async (statusOpts) => {
          capturedOptions = statusOpts;
          return {
            found: true,
            path: "/custom/cache/dir/chrome",
            version: "Chrome for Testing 131.0.0",
            source: "managed-cache",
          };
        },
      }),
    ).toBe(0);
    expect(capturedOptions?.cacheDir).toBe("/custom/cache/dir");
    expect(capturedOptions?.env?.DEVTOOLS_BROWSERS_DIR).toBe("/custom/env");
    const stdout = output.stdout.join("\n");
    expect(stdout).toContain("Chromium-compatible browser found:");
    expect(stdout).toContain("/custom/cache/dir/chrome");
    expect(stdout).toContain("Chrome for Testing 131.0.0");
    expect(stdout).toContain("managed-cache");
  });

  test("runBrowserStatusCommand returns 1 without calling process.exit", async () => {
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => {}) as never,
    );
    try {
      const code = await runBrowserStatusCommand(
        { json: true },
        {
          output: createBufferOutput(),
          getBrowserStatus: async () => ({
            found: false,
            code: "BROWSER_NOT_FOUND",
            error: "Not found",
          }),
        },
      );
      expect(code).toBe(1);
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
    }
  });

  test("runBrowserInstallCommand returns 1 without calling process.exit", async () => {
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => {}) as never,
    );
    try {
      const code = await runBrowserInstallCommand(
        {},
        {
          output: createBufferOutput(),
          installBrowser: async () => {
            throw new Error("Download failure");
          },
        },
      );
      expect(code).toBe(1);
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
    }
  });

  test("runBrowserInstallCommand forwards AbortSignal and returns 130 when aborted", async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;

    const code = await runBrowserInstallCommand(
      { signal: controller.signal },
      {
        output: createBufferOutput(),
        installBrowser: async (opts) => {
          capturedSignal = opts?.signal;
          controller.abort(new Error("SIGINT"));
          throw new Error("Browser installation was aborted");
        },
      },
    );
    expect(capturedSignal).toBe(controller.signal);
    expect(code).toBe(130);
  });

  test("runBrowserStatusCommand skips error output and returns 130 when aborted in human and --json modes", async () => {
    const humanOut = createBufferOutput();
    const humanController = new AbortController();
    let humanCapturedSignal: AbortSignal | undefined;
    const humanCode = await runBrowserStatusCommand(
      { signal: humanController.signal },
      {
        output: humanOut,
        getBrowserStatus: async (opts) => {
          humanCapturedSignal = opts?.signal;
          humanController.abort(new Error("SIGINT"));
          return {
            found: false,
            error: "Browser resolution was aborted",
          };
        },
      },
    );
    expect(humanCapturedSignal).toBe(humanController.signal);
    expect(humanCode).toBe(130);
    expect(humanOut.stdout).toEqual([]);
    expect(humanOut.stderr).toEqual([]);

    const jsonOut = createBufferOutput();
    const jsonController = new AbortController();
    let jsonCapturedSignal: AbortSignal | undefined;
    const jsonCode = await runBrowserStatusCommand(
      { json: true, signal: jsonController.signal },
      {
        output: jsonOut,
        getBrowserStatus: async (opts) => {
          jsonCapturedSignal = opts?.signal;
          jsonController.abort(new Error("SIGTERM"));
          return {
            found: false,
            error: "Browser resolution was aborted",
          };
        },
      },
    );
    expect(jsonCapturedSignal).toBe(jsonController.signal);
    expect(jsonCode).toBe(130);
    expect(jsonOut.stdout).toEqual([]);
    expect(jsonOut.stderr).toEqual([]);
  });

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
    const parsed = JSON.parse(output.stdout.join("\n"));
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
