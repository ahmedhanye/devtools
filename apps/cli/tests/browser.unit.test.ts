import type { OutputPort } from "@devtools/core/node";
import { describe, expect, spyOn, test } from "bun:test";
import { Command } from "commander";
import { createProgram } from "../src";
import {
  type BrowserInstallOptions,
  type BrowserStatusOptions,
  registerBrowserCommands,
  runBrowserInstallCommand,
  runBrowserStatusCommand,
} from "../src/commands/browser";

describe("CLI Browser Command Surface (Unit)", () => {
  test("createProgram registers browser command with install and status subcommands", () => {
    const program = createProgram();
    const browserCmd = program.commands.find((cmd) => cmd.name() === "browser");
    expect(browserCmd).toBeDefined();

    const subcommands = browserCmd?.commands.map((cmd) => cmd.name());
    expect(subcommands).toContain("install");
    expect(subcommands).toContain("status");

    const statusCmd = browserCmd?.commands.find(
      (cmd) => cmd.name() === "status",
    );
    const statusOptionNames = statusCmd?.options.map((opt) => opt.name());
    expect(statusOptionNames).toContain("json");
    expect(statusOptionNames).toContain("chrome-path");
    expect(statusOptionNames).toContain("path");

    const installCmd = browserCmd?.commands.find(
      (cmd) => cmd.name() === "install",
    );
    const installOptionNames = installCmd?.options.map((opt) => opt.name());
    expect(installOptionNames).toContain("path");
  });

  test("exports runBrowserStatusCommand and runBrowserInstallCommand as async functions", () => {
    expect(typeof runBrowserStatusCommand).toBe("function");
    expect(typeof runBrowserInstallCommand).toBe("function");
  });

  test("status command exits 1 with remediation error in human mode when no browser is found", async () => {
    const errors: string[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => errors.push(args.join(" "));
    let exitCode: number | undefined;

    try {
      await runBrowserStatusCommand(
        {},
        {
          exit: (code) => {
            exitCode = code;
          },
          getBrowserStatus: async () => ({
            found: false,
            code: "BROWSER_NOT_FOUND",
            error:
              'No Chromium-compatible browser found.\nRun "devtools browser install" to install Chrome for Testing,\nor pass "--chrome-path <path>" to specify an existing binary.',
          }),
        },
      );
      expect(exitCode).toBe(1);
    } finally {
      console.error = origError;
    }

    const combined = errors.join("\n");
    expect(combined).toContain("No Chromium-compatible browser found.");
    expect(combined).toContain('Run "devtools browser install"');
  });

  test("forwards AbortSignal to getBrowserStatus when provided", async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    const origLog = console.log;
    console.log = () => {};
    try {
      await runBrowserStatusCommand(
        { json: true, signal: controller.signal },
        {
          exit: () => {},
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
      expect(capturedSignal).toBe(controller.signal);
    } finally {
      console.log = origLog;
    }
  });

  test("runBrowserStatusCommand isolates stdout and stderr color formatting for redirected output", async () => {
    const origLog = console.log;
    const origErr = console.error;
    const stdoutLogs: string[] = [];
    const stderrLogs: string[] = [];
    console.log = (...args: unknown[]) =>
      stdoutLogs.push(args.map(String).join(" "));
    console.error = (...args: unknown[]) =>
      stderrLogs.push(args.map(String).join(" "));

    try {
      // Case 1: Browser not found - stderr is TTY, stdout is redirected (non-TTY)
      await runBrowserStatusCommand(
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: true,
          isStdoutTTY: false,
          exit: () => {},
          getBrowserStatus: async () => ({
            found: false,
            code: "BROWSER_NOT_FOUND",
            error: "Browser not found",
          }),
        },
      );

      const stderrCombined1 = stderrLogs.join("\n");
      // Diagnostic on stderr should be colorized because isStderrTTY is true
      expect(stderrCombined1.includes("\x1b[")).toBe(true);
      expect(stderrCombined1).toContain("Browser not found");

      stdoutLogs.length = 0;
      stderrLogs.length = 0;

      // Case 2: Browser not found - stderr is redirected (non-TTY), stdout is TTY
      await runBrowserStatusCommand(
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: false,
          isStdoutTTY: true,
          exit: () => {},
          getBrowserStatus: async () => ({
            found: false,
            code: "BROWSER_NOT_FOUND",
            error: "Browser not found",
          }),
        },
      );

      const stderrCombined2 = stderrLogs.join("\n");
      // Diagnostic on stderr should be plain text because isStderrTTY is false
      expect(stderrCombined2.includes("\x1b[")).toBe(false);
      expect(stderrCombined2).toContain("Browser not found");

      stdoutLogs.length = 0;
      stderrLogs.length = 0;

      // Case 3: Browser found - stdout is redirected (non-TTY), stderr is TTY
      await runBrowserStatusCommand(
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: true,
          isStdoutTTY: false,
          exit: () => {},
          getBrowserStatus: async () => ({
            found: true,
            path: "/path/to/chrome",
            version: "130.0.0",
            source: "system",
          }),
        },
      );

      const stdoutCombined3 = stdoutLogs.join("\n");
      // Result on stdout redirected to file should be plain text
      expect(stdoutCombined3.includes("\x1b[")).toBe(false);
      expect(stdoutCombined3).toContain("Chromium-compatible browser found:");

      stdoutLogs.length = 0;
      stderrLogs.length = 0;

      // Case 4: Browser found - stdout is TTY, stderr is redirected (non-TTY)
      await runBrowserStatusCommand(
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: false,
          isStdoutTTY: true,
          exit: () => {},
          getBrowserStatus: async () => ({
            found: true,
            path: "/path/to/chrome",
            version: "130.0.0",
            source: "system",
          }),
        },
      );

      const stdoutCombined4 = stdoutLogs.join("\n");
      // Result on stdout interactive terminal should be colorized
      expect(stdoutCombined4.includes("\x1b[")).toBe(true);
      expect(stdoutCombined4).toContain("Chromium-compatible browser found:");
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
  });

  test("status command exits 1 with JSON payload in --json mode when no browser is found", async () => {
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.join(" "));
    let exitCode: number | undefined;

    try {
      await runBrowserStatusCommand(
        { json: true },
        {
          exit: (code) => {
            exitCode = code;
          },
          getBrowserStatus: async () => ({
            found: false,
            code: "BROWSER_NOT_FOUND",
            error:
              'No Chromium-compatible browser found.\nRun "devtools browser install" to install Chrome for Testing,\nor pass "--chrome-path <path>" to specify an existing binary.',
          }),
        },
      );
      expect(exitCode).toBe(1);
    } finally {
      console.log = origLog;
    }

    const output = logs.join("\n");
    const parsed = JSON.parse(output.trim());
    expect(parsed.found).toBe(false);
    expect(parsed.code).toBe("BROWSER_NOT_FOUND");
    expect(parsed.error).toContain("No Chromium-compatible browser found.");
    expect(parsed.error).toContain('Run "devtools browser install"');
  });

  test("runBrowserInstallCommand executes installer and outputs success", async () => {
    const mockInstalledPath = "/mock/cache/dir/installed-browser";
    const logs: string[] = [];
    const stderrProgress: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.map(String).join(" "));

    try {
      await runBrowserInstallCommand(
        { path: "/mock/cache/dir" },
        {
          isStderrTTY: false,
          exit: () => {},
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

      const combinedLogs = logs.join("\n");
      expect(combinedLogs).toContain("Successfully installed");
      expect(combinedLogs).toContain("chrome-headless-shell@130.0.6723.69");
      expect(combinedLogs).toContain(mockInstalledPath);
      expect(stderrProgress).toEqual([]);
    } finally {
      console.log = origLog;
    }
  });

  test("runBrowserInstallCommand isolates stdout and stderr color formatting for redirected output", async () => {
    const origLog = console.log;
    const origErr = console.error;
    const stdoutLogs: string[] = [];
    const stderrLogs: string[] = [];
    console.log = (...args: unknown[]) =>
      stdoutLogs.push(args.map(String).join(" "));
    console.error = (...args: unknown[]) =>
      stderrLogs.push(args.map(String).join(" "));

    try {
      // Case 1: stderr is TTY, stdout is redirected (non-TTY)
      await runBrowserInstallCommand(
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: true,
          isStdoutTTY: false,
          exit: () => {},
          writeStderr: () => {},
          installBrowser: async () => ({
            executablePath: "/path/to/chrome",
            buildId: "130.0.0",
            browser: "chrome-headless-shell",
          }),
        },
      );

      const stderrCombined = stderrLogs.join("\n");
      const stdoutCombined = stdoutLogs.join("\n");
      // Diagnostic on stderr should be colorized
      expect(stderrCombined.includes("\x1b[")).toBe(true);
      // Result on stdout redirected to file should be sanitized plain text
      expect(stdoutCombined.includes("\x1b[")).toBe(false);

      stdoutLogs.length = 0;
      stderrLogs.length = 0;

      // Case 2: stderr is redirected (non-TTY), stdout is TTY
      await runBrowserInstallCommand(
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: false,
          isStdoutTTY: true,
          exit: () => {},
          writeStderr: () => {},
          installBrowser: async () => ({
            executablePath: "/path/to/chrome",
            buildId: "130.0.0",
            browser: "chrome-headless-shell",
          }),
        },
      );

      const stderrCombined2 = stderrLogs.join("\n");
      const stdoutCombined2 = stdoutLogs.join("\n");
      // Diagnostic on stderr redirected should be plain text
      expect(stderrCombined2.includes("\x1b[")).toBe(false);
      // Result on stdout interactive terminal should be colorized
      expect(stdoutCombined2.includes("\x1b[")).toBe(true);
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
  });

  test("runBrowserInstallCommand reports download progress when isTTY is true", async () => {
    const mockInstalledPath = "/mock/cache/dir/installed-browser";
    const stderrChunks: string[] = [];

    await runBrowserInstallCommand(
      { path: "/mock/cache/dir" },
      {
        isTTY: true,
        exit: () => {},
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

    const joined = stderrChunks.join("");
    expect(joined).toContain("Downloading chrome-headless-shell: 1%");
    expect(joined).toContain("Downloading chrome-headless-shell: 0%");
    expect(joined).toContain("Downloading chrome-headless-shell: 50%");
    expect(joined).toContain("Downloading chrome-headless-shell: 100%");
    expect(joined).not.toContain("-1000%");
    expect(joined).not.toContain("Infinity%");
    expect(joined).toContain("\n");
  });

  test("runBrowserInstallCommand logs error and exits code 1 on failure", async () => {
    const errLogs: string[] = [];
    const origErr = console.error;
    console.error = (...args: unknown[]) =>
      errLogs.push(args.map(String).join(" "));
    let exitCalledWith: number | undefined;

    try {
      await runBrowserInstallCommand(
        { path: "/mock/cache/dir" },
        {
          exit: (code) => {
            exitCalledWith = code;
          },
          installBrowser: async () => {
            throw new Error("Disk full error");
          },
        },
      );

      expect(exitCalledWith).toBe(1);
      const combinedErrors = errLogs.join("\n");
      expect(combinedErrors).toContain(
        "Failed to install browser: Disk full error",
      );
    } finally {
      console.error = origErr;
    }
  });

  test("runBrowserInstallCommand error logging respects isStderrTTY color formatting", async () => {
    const origErr = console.error;
    const stderrLogs: string[] = [];
    console.error = (...args: unknown[]) =>
      stderrLogs.push(args.map(String).join(" "));
    let exitCode: number | undefined;

    try {
      // With isStderrTTY = false, error message should not contain ANSI colors
      await runBrowserInstallCommand(
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: false,
          exit: (code) => {
            exitCode = code;
          },
          installBrowser: async () => {
            throw new Error("Hermetic failure");
          },
        },
      );
      expect(exitCode).toBe(1);
      expect(
        stderrLogs.some((l) =>
          l.includes("Failed to install browser: Hermetic failure"),
        ),
      ).toBe(true);
      expect(stderrLogs.some((l) => l.includes("\x1b["))).toBe(false);

      stderrLogs.length = 0;
      // With isStderrTTY = true, error message should contain ANSI colors
      await runBrowserInstallCommand(
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: true,
          exit: (code) => {
            exitCode = code;
          },
          installBrowser: async () => {
            throw new Error("Color failure");
          },
        },
      );
      expect(exitCode).toBe(1);
      expect(
        stderrLogs.some((l) =>
          l.includes("Failed to install browser: Color failure"),
        ),
      ).toBe(true);
      expect(stderrLogs.some((l) => l.includes("\x1b["))).toBe(true);
    } finally {
      console.error = origErr;
    }
  });

  test("runBrowserInstallCommand writes newline on failure when isTTY is true", async () => {
    const errLogs: string[] = [];
    const stderrChunks: string[] = [];
    const origErr = console.error;
    console.error = (...args: unknown[]) =>
      errLogs.push(args.map(String).join(" "));
    let exitCalledWith: number | undefined;

    try {
      await runBrowserInstallCommand(
        { path: "/mock/cache/dir" },
        {
          isTTY: true,
          writeStderr: (chunk: string) => stderrChunks.push(chunk),
          exit: (code) => {
            exitCalledWith = code;
          },
          installBrowser: async () => {
            throw new Error("Network timeout");
          },
        },
      );

      expect(exitCalledWith).toBe(1);
      expect(stderrChunks).toContain("\n");
    } finally {
      console.error = origErr;
    }
  });

  test("runBrowserInstallCommand forwards env option to installBrowser", async () => {
    type InstallDeps = NonNullable<
      Parameters<typeof runBrowserInstallCommand>[1]
    >;
    let capturedOptions: Parameters<
      NonNullable<InstallDeps["installBrowser"]>
    >[0];
    const origErr = console.error;
    console.error = () => {};

    try {
      await runBrowserInstallCommand(
        { path: "/mock/cache/dir", env: { CUSTOM_VAR: "test" } },
        {
          exit: () => {},
          installBrowser: async (opts) => {
            capturedOptions = opts;
            return {
              executablePath: "/mock/cache/dir/chrome",
              buildId: "130.0.0",
              browser: "chrome-headless-shell",
            };
          },
        },
      );
      expect(capturedOptions?.env?.CUSTOM_VAR).toBe("test");
    } finally {
      console.error = origErr;
    }
  });

  test("runBrowserStatusCommand forwards path option as cacheDir to getBrowserStatus", async () => {
    type StatusDeps = NonNullable<
      Parameters<typeof runBrowserStatusCommand>[1]
    >;
    let capturedOptions: Parameters<
      NonNullable<StatusDeps["getBrowserStatus"]>
    >[0];
    const origLog = console.log;
    const logged: string[] = [];
    console.log = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    };
    try {
      await runBrowserStatusCommand(
        {
          path: "/custom/cache/dir",
          env: { DEVTOOLS_BROWSERS_DIR: "/custom/env" },
        },
        {
          exit: () => {},
          getBrowserStatus: async (opts) => {
            capturedOptions = opts;
            return {
              found: true,
              path: "/custom/cache/dir/chrome",
              version: "Chrome for Testing 131.0.0",
              source: "managed-cache",
            };
          },
        },
      );
      expect(capturedOptions?.cacheDir).toBe("/custom/cache/dir");
      expect(capturedOptions?.env?.DEVTOOLS_BROWSERS_DIR).toBe("/custom/env");
      const output = logged.join("\n");
      expect(output).toContain("Chromium-compatible browser found:");
      expect(output).toContain("/custom/cache/dir/chrome");
      expect(output).toContain("Chrome for Testing 131.0.0");
      expect(output).toContain("managed-cache");
    } finally {
      console.log = origLog;
    }
  });

  test("runBrowserStatusCommand invokes injected exit(1) without calling process.exit", async () => {
    const exitCodes: number[] = [];
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => {}) as never,
    );
    try {
      await runBrowserStatusCommand(
        { json: true },
        {
          exit: (code) => {
            exitCodes.push(code);
          },
          getBrowserStatus: async () => ({
            found: false,
            code: "BROWSER_NOT_FOUND",
            error: "Not found",
          }),
        },
      );
      expect(exitCodes).toEqual([1]);
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
    }
  });

  test("runBrowserInstallCommand invokes injected exit(1) without calling process.exit", async () => {
    const exitCodes: number[] = [];
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => {}) as never,
    );
    const origError = console.error;
    console.error = () => {};
    try {
      await runBrowserInstallCommand(
        {},
        {
          exit: (code) => {
            exitCodes.push(code);
          },
          installBrowser: async () => {
            throw new Error("Download failure");
          },
        },
      );
      expect(exitCodes).toEqual([1]);
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      console.error = origError;
      exitSpy.mockRestore();
    }
  });

  test("registerBrowserCommands dispatches status and install actions through Commander", async () => {
    const program = new Command();
    program.name("devtools");
    let statusCalledWithOptions: BrowserStatusOptions | undefined;
    let installCalledWithOptions: BrowserInstallOptions | undefined;

    registerBrowserCommands(program, {
      exit: () => {},
      runBrowserStatusCommand: async (opts) => {
        statusCalledWithOptions = opts;
      },
      runBrowserInstallCommand: async (opts) => {
        installCalledWithOptions = opts;
      },
    });

    await program.parseAsync([
      "node",
      "devtools",
      "browser",
      "status",
      "--json",
      "--chrome-path",
      "/custom/chrome",
    ]);
    expect(statusCalledWithOptions?.json).toBe(true);
    expect(statusCalledWithOptions?.chromePath).toBe("/custom/chrome");

    await program.parseAsync([
      "node",
      "devtools",
      "browser",
      "install",
      "--path",
      "/custom/cache",
    ]);
    expect(installCalledWithOptions?.path).toBe("/custom/cache");
  });

  test("registerBrowserCommands forwards AbortSignal, env, output, and exit seams to status and install", async () => {
    const program = new Command();
    program.name("devtools");
    const controller = new AbortController();
    const env = { NO_COLOR: "1" };
    const output: OutputPort = { writeStdout: () => {}, writeStderr: () => {} };
    let statusSignal: AbortSignal | undefined;
    let installSignal: AbortSignal | undefined;
    let statusEnv: Record<string, string | undefined> | undefined;
    let installEnv: Record<string, string | undefined> | undefined;
    let statusOutput: OutputPort | undefined;
    let installOutput: OutputPort | undefined;
    let statusExit: ((code: number) => void) | undefined;
    let installExit: ((code: number) => void) | undefined;
    const exit = () => {};

    registerBrowserCommands(program, {
      signal: controller.signal,
      env,
      output,
      exit,
      runBrowserStatusCommand: async (opts, deps) => {
        statusSignal = opts?.signal;
        statusEnv = opts?.env;
        statusOutput = deps?.output;
        statusExit = deps?.exit;
      },
      runBrowserInstallCommand: async (opts, deps) => {
        installSignal = opts?.signal;
        installEnv = opts?.env;
        installOutput = deps?.output;
        installExit = deps?.exit;
      },
    });

    await program.parseAsync(["node", "devtools", "browser", "status"]);
    expect(statusSignal).toBe(controller.signal);
    expect(statusEnv).toBe(env);
    expect(statusOutput).toBe(output);
    expect(statusExit).toBe(exit);

    await program.parseAsync(["node", "devtools", "browser", "install"]);
    expect(installSignal).toBe(controller.signal);
    expect(installEnv).toBe(env);
    expect(installOutput).toBe(output);
    expect(installExit).toBe(exit);

    // Explicit options.env overrides deps.env
    const explicitEnv = { NO_COLOR: "0" };
    const browserCmd = program.commands.find((c) => c.name() === "browser")!;
    const statusCmd = browserCmd.commands.find((c) => c.name() === "status")!;
    statusCmd.hook("preAction", () => {
      statusCmd.setOptionValue("env", explicitEnv);
    });
    await program.parseAsync(["node", "devtools", "browser", "status"]);
    expect(statusEnv).toBe(explicitEnv);

    // Omitting output and signal leaves them absent from forwarded options/deps
    const minimalProgram = new Command();
    minimalProgram.name("devtools");
    let hasSignalKey = true;
    let hasOutputKey = true;
    let hasEnvKey = true;
    registerBrowserCommands(minimalProgram, {
      exit,
      runBrowserStatusCommand: async (opts, deps) => {
        hasSignalKey = opts !== undefined && "signal" in opts;
        hasEnvKey = opts !== undefined && "env" in opts;
        hasOutputKey = "output" in deps;
      },
    });
    await minimalProgram.parseAsync(["node", "devtools", "browser", "status"]);
    expect(hasSignalKey).toBe(false);
    expect(hasEnvKey).toBe(false);
    expect(hasOutputKey).toBe(false);
  });

  test("runBrowserInstallCommand forwards AbortSignal and skips exit(1) when aborted", async () => {
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    const exitCodes: Array<number | undefined> = [];
    const origErr = console.error;
    console.error = () => {};

    try {
      await runBrowserInstallCommand(
        { signal: controller.signal },
        {
          exit: (code) => {
            exitCodes.push(code);
          },
          installBrowser: async (opts) => {
            capturedSignal = opts?.signal;
            controller.abort(new Error("SIGINT"));
            throw new Error("Browser installation was aborted");
          },
        },
      );
      expect(capturedSignal).toBe(controller.signal);
      expect(exitCodes).toEqual([]);
    } finally {
      console.error = origErr;
    }
  });

  test("runBrowserStatusCommand skips error output and exit(1) when aborted in human and --json modes", async () => {
    const origLog = console.log;
    const origErr = console.error;
    const stdoutLogs: string[] = [];
    const stderrLogs: string[] = [];
    console.log = (...args: unknown[]) =>
      stdoutLogs.push(args.map(String).join(" "));
    console.error = (...args: unknown[]) =>
      stderrLogs.push(args.map(String).join(" "));

    try {
      const humanController = new AbortController();
      const humanExitCodes: number[] = [];
      let humanCapturedSignal: AbortSignal | undefined;
      await runBrowserStatusCommand(
        { signal: humanController.signal },
        {
          exit: (code) => {
            humanExitCodes.push(code);
          },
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
      expect(humanExitCodes).toEqual([]);
      expect(stdoutLogs).toEqual([]);
      expect(stderrLogs).toEqual([]);

      const jsonController = new AbortController();
      const jsonExitCodes: number[] = [];
      let jsonCapturedSignal: AbortSignal | undefined;
      await runBrowserStatusCommand(
        { json: true, signal: jsonController.signal },
        {
          exit: (code) => {
            jsonExitCodes.push(code);
          },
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
      expect(jsonExitCodes).toEqual([]);
      expect(stdoutLogs).toEqual([]);
      expect(stderrLogs).toEqual([]);
    } finally {
      console.log = origLog;
      console.error = origErr;
    }
  });
});
