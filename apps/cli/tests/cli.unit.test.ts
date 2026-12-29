import { describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database as BunSqliteDatabase } from "bun:sqlite";
import { Command, CommanderError } from "commander";
import { APP_VERSION } from "@devtools/core";
import {
  createBufferOutput,
  createMemorySignalSource,
} from "@devtools/core/node";
import { BunDbPlatformLayer, initializeBaselineSchema } from "@devtools/db";
import * as Effect from "effect/Effect";
import { createProgram, executeCliMain, runCli } from "../src/app";
import * as programModule from "../src/app/program";
import { createLazyLighthouseStore } from "../src/app/program";
import { registerWebCommand, runWebCommand } from "../src/commands/web";

describe("CLI Program Configuration & Seam Tests (Unit)", () => {
  test("createProgram initializes command options and metadata", () => {
    const program = createProgram();
    expect(program.name()).toBe("devtools");
    expect(program.version()).toBe(APP_VERSION);

    const webCommand = program.commands.find((cmd) => cmd.name() === "web");
    expect(webCommand).toBeDefined();

    const optionNames = webCommand?.options.map((opt) => opt.name());
    expect(optionNames).toContain("port");
    expect(optionNames).toContain("host");
    expect(optionNames).toContain("static-dir");
  });

  test("createProgram parses web options accurately", () => {
    const program = createProgram();
    const webCommand = program.commands.find((cmd) => cmd.name() === "web");
    webCommand?.action(() => {});
    program.parse(["web", "--port", "5000", "--host", "0.0.0.0"], {
      from: "user",
    });
    expect(webCommand?.opts().port).toBe(5000);
    expect(webCommand?.opts().host).toBe("0.0.0.0");
  });

  test("createProgram rejects invalid port argument", () => {
    const program = createProgram();
    const webCommand = program.commands.find((cmd) => cmd.name() === "web");
    webCommand?.exitOverride();
    webCommand?.configureOutput({ writeErr: () => {} });
    expect(() => {
      program.parse(["web", "--port", "4000abc"], { from: "user" });
    }).toThrow();
  });

  test("runWebCommand exports correctly as a callable async function", () => {
    expect(typeof runWebCommand).toBe("function");
  });

  test("runWebCommand handles occupied port when isInteractive is omitted across TTY and non-TTY runners", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("occupied"),
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();
    const exitCodes: number[] = [];

    try {
      const result = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          // Avoid hanging on @inquirer/prompts when test runner executes inside a PTY
          confirm: async () => false,
          output,
          exit: (code) => {
            exitCodes.push(code);
          },
        },
      );
      expect(result).toBeUndefined();
      expect(exitCodes).toEqual([1]);
      expect(output.stderr.length).toBeGreaterThan(0);
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand boots daemon on next available port when interactive conflict is accepted", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("occupied"),
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();
    const signals = createMemorySignalSource();
    const exitCodes: number[] = [];

    try {
      const instance = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => true,
          output,
          signals,
          exit: (code) => {
            exitCodes.push(code);
          },
        },
      );
      expect(instance).toBeDefined();
      expect(instance?.port).not.toBe(occupiedPort);
      expect(exitCodes).toEqual([]);
      expect(output.stdout.join("\n")).toContain(
        `DevTools daemon listening on http://127.0.0.1:${instance?.port}`,
      );
      await instance?.stop();
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand registers shutdown handler and logs to stderr on signal", async () => {
    const signals = createMemorySignalSource();
    const output = createBufferOutput();
    const exitCodes: Array<number | undefined> = [];

    const instance = await runWebCommand(
      { port: 0, host: "127.0.0.1" },
      {
        signals,
        output,
        exit: (code) => {
          exitCodes.push(code);
        },
      },
    );
    expect(instance).toBeDefined();
    expect(signals.listenerCount("SIGINT")).toBe(1);
    expect(signals.listenerCount("SIGTERM")).toBe(1);
    expect(output.stdout.join("\n")).toContain(
      "DevTools daemon listening on http://127.0.0.1:",
    );

    signals.emit("SIGTERM");
    await Bun.sleep(20);
    expect(output.stderr.join("\n")).toContain(
      "Received SIGTERM. Shutting down",
    );
    expect(exitCodes).toEqual([0]);
    expect(signals.listenerCount("SIGTERM")).toBe(0);
  });

  test("runWebCommand detaches default process signal handlers when stopped programmatically", async () => {
    const beforeSigint = process.listenerCount("SIGINT");
    const beforeSigterm = process.listenerCount("SIGTERM");
    const origLog = console.log;
    console.log = () => {};
    try {
      const instance = await runWebCommand(
        { port: 0, host: "127.0.0.1" },
        { exit: () => {} },
      );
      expect(instance).toBeDefined();
      expect(process.listenerCount("SIGINT")).toBe(beforeSigint + 1);
      expect(process.listenerCount("SIGTERM")).toBe(beforeSigterm + 1);

      await instance?.stop();
      expect(process.listenerCount("SIGINT")).toBe(beforeSigint);
      expect(process.listenerCount("SIGTERM")).toBe(beforeSigterm);
    } finally {
      console.log = origLog;
    }
  });

  test("runWebCommand logs formatted error and exits 1 when daemon teardown rejects", async () => {
    const signals = createMemorySignalSource();
    const output = createBufferOutput();
    const exitCodes: Array<number | undefined> = [];

    const instance = await runWebCommand(
      { port: 0, host: "127.0.0.1" },
      {
        signals,
        output,
        startDaemon: () => ({
          server: {} as never,
          port: 4000,
          hostname: "127.0.0.1",
          staticDir: "/tmp/static",
          stop: () => {
            throw new Error("boom-work");
          },
        }),
        exit: (code) => {
          exitCodes.push(code);
        },
      },
    );
    expect(instance).toBeDefined();

    signals.emit("SIGTERM");
    await Bun.sleep(20);
    expect(output.stderr.join("\n")).toContain(
      "Error during daemon shutdown: boom-work",
    );
    expect(exitCodes).toEqual([1]);

    const signals2 = createMemorySignalSource();
    const output2 = createBufferOutput();
    const exitCodes2: Array<number | undefined> = [];
    await runWebCommand(
      { port: 0, host: "127.0.0.1" },
      {
        signals: signals2,
        output: output2,
        startDaemon: () => ({
          server: {} as never,
          port: 4000,
          hostname: "127.0.0.1",
          staticDir: "/tmp/static",
          stop: () => {
            // oxlint-disable-next-line typescript/only-throw-error -- intentional non-Error throw test
            throw "raw-shutdown-err";
          },
        }),
        exit: (code) => {
          exitCodes2.push(code);
        },
      },
    );
    signals2.emit("SIGINT");
    await Bun.sleep(20);
    expect(output2.stderr.join("\n")).toContain(
      "Error during daemon shutdown: raw-shutdown-err",
    );
    expect(exitCodes2).toEqual([1]);
  });

  test("runWebCommand resolves configuration through options.env seam without reading global process.env", async () => {
    const output = createBufferOutput();
    const signals = createMemorySignalSource();
    const instance = await runWebCommand(
      {
        env: {
          PORT: "0",
          HOST: "127.0.0.1",
          NODE_ENV: "test",
        },
      },
      { output, signals, exit: () => {} },
    );
    expect(instance).toBeDefined();
    expect(instance?.hostname).toBe("127.0.0.1");
    await instance?.stop();
  });

  test("runWebCommand logs actionable config errors and calls deps.exit(1) without monkey-patching process.exit", async () => {
    const cases = [
      {
        options: { env: { PORT: "99999" } },
        expected:
          'Invalid environment variable PORT="99999": must be an integer between 0 and 65535',
      },
      {
        options: { host: "", port: 0, env: {} },
        expected:
          'Invalid --host "": must be a non-empty hostname or IP address',
      },
      {
        options: { staticDir: "", port: 0, env: {} },
        expected: "Invalid --static-dir: path must not be empty",
      },
    ];

    for (const testCase of cases) {
      let exitCode: number | undefined;
      const output = createBufferOutput();
      const result = await runWebCommand(testCase.options, {
        output,
        exit: (code) => {
          exitCode = code;
        },
      });
      expect(result).toBeUndefined();
      expect(exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(testCase.expected);
    }
  });

  test("runWebCommand returns undefined and calls deps.exit(1) on port conflict when user declines", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    let exitCode: number | undefined;
    const output = createBufferOutput();

    try {
      const result = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => false,
          output,
          exit: (code) => {
            exitCode = code;
          },
        },
      );
      expect(result).toBeUndefined();
      expect(exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain("Aborted server start.");
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns undefined and calls deps.exit(1) when interactive prompt throws", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    let exitCode: number | undefined;
    const output = createBufferOutput();

    try {
      const result = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => {
            throw new Error("terminal aborted");
          },
          output,
          exit: (code) => {
            exitCode = code;
          },
        },
      );
      expect(result).toBeUndefined();
      expect(exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(
        "Error: Interactive port conflict prompt failed: terminal aborted",
      );
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand treats ExitPromptError and aborted signal during port prompt as clean Ctrl+C cancel", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;

    try {
      // Case A: ExitPromptError without aborted host signal exits 130 cleanly
      let exitCodeA: number | undefined;
      const outputA = createBufferOutput();
      const resultA = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => {
            throw Object.assign(new Error("User force closed the prompt"), {
              name: "ExitPromptError",
            });
          },
          output: outputA,
          exit: (code) => {
            exitCodeA = code;
          },
        },
      );
      expect(resultA).toBeUndefined();
      expect(outputA.stderr).toEqual([]);
      expect(exitCodeA).toBe(130);

      // Case B: Already-aborted signal suppresses exit() so main.ts owns exit 130
      let exitCodeB: number | undefined;
      const outputB = createBufferOutput();
      const controller = new AbortController();
      const resultB = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          signal: controller.signal,
          confirm: async () => {
            controller.abort(new Error("Received SIGINT"));
            throw new Error("prompt closed");
          },
          output: outputB,
          exit: (code) => {
            exitCodeB = code;
          },
        },
      );
      expect(resultB).toBeUndefined();
      expect(outputB.stderr).toEqual([]);
      expect(exitCodeB).toBeUndefined();
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns undefined and calls deps.exit(1) on port conflict in non-interactive mode", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    let exitCode: number | undefined;
    const output = createBufferOutput();

    try {
      const result = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => false,
          output,
          exit: (code) => {
            exitCode = code;
          },
        },
      );
      expect(result).toBeUndefined();
      expect(exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(
        `Port ${occupiedPort} is already in use`,
      );
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns undefined and calls deps.exit(1) when no port available in range", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    let exitCode: number | undefined;
    const output = createBufferOutput();

    try {
      const result = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          findNextAvailablePort: () => null,
          output,
          exit: (code) => {
            exitCode = code;
          },
        },
      );
      expect(result).toBeUndefined();
      expect(exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(
        "no available port was found in range",
      );
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand forwards borrowed getDb and disposes it after instance.stop() in LIFO order", async () => {
    const order: string[] = [];
    const output = createBufferOutput();
    const signals = createMemorySignalSource();
    const fakeDb = { path: ":memory:" } as never;

    const instance = await runWebCommand(
      { port: 0, host: "127.0.0.1" },
      {
        output,
        signals,
        exit: () => {},
        getDb: () => fakeDb,
        disposeDb: async () => {
          order.push("disposeDb");
        },
        startDaemon: (opts) => {
          expect(opts?.db).toBe(fakeDb);
          return {
            server: {} as never,
            port: 4000,
            hostname: "127.0.0.1",
            staticDir: "/tmp/static",
            stop: async () => {
              order.push("stopDaemon");
            },
          };
        },
      },
    );
    expect(instance).toBeDefined();
    await instance?.stop();
    expect(order).toEqual(["stopDaemon", "disposeDb"]);
  });

  test("runWebCommand returns undefined and calls deps.exit(1) when startDaemon throws", async () => {
    let exitCode: number | undefined;
    const output = createBufferOutput();

    const result = await runWebCommand(
      { port: 0, staticDir: "/path/that/does/not/exist/at/all" },
      {
        output,
        exit: (code) => {
          exitCode = code;
        },
      },
    );
    expect(result).toBeUndefined();
    expect(exitCode).toBe(1);
    expect(output.stderr.join("\n")).toContain(
      "Static assets directory not found",
    );
  });

  test("runCli dispatches help, flag errors, and subcommands via deps seams without monkey-patching process globals", async () => {
    const noArgSignals = createMemorySignalSource();
    const noArgOutput = createBufferOutput();
    await runCli(["bun", "devtools"], {
      signals: noArgSignals,
      output: noArgOutput,
      exit: () => {},
    });
    expect(noArgOutput.stdout.join("\n")).toContain("Usage: devtools");
    expect(noArgOutput.stdout.join("\n")).toContain("Commands:");
    expect(noArgSignals.listenerCount("SIGINT")).toBe(0);
    expect(noArgSignals.listenerCount("SIGTERM")).toBe(0);

    const helpSignals = createMemorySignalSource();
    const helpOutput = createBufferOutput();
    const helpExitCodes: number[] = [];
    await runCli(["bun", "devtools", "--help"], {
      signals: helpSignals,
      output: helpOutput,
      exit: (code) => {
        helpExitCodes.push(code);
      },
    });
    expect(helpExitCodes).toEqual([0]);
    expect(helpOutput.stdout.join("\n")).toContain("Usage: devtools");

    const errSignals = createMemorySignalSource();
    const errOutput = createBufferOutput();
    const errExitCodes: number[] = [];
    await runCli(["bun", "devtools", "--unknown-flag"], {
      signals: errSignals,
      output: errOutput,
      exit: (code) => {
        errExitCodes.push(code);
      },
    });
    expect(errExitCodes).toEqual([1]);
    expect(errOutput.stderr.join("\n")).toContain("unknown option");

    await expect(
      runCli(["bun", "devtools"], {
        signals: createMemorySignalSource(),
        output: {
          writeStdout: () => {
            throw new Error("stdout broken");
          },
          writeStderr: () => {},
        },
        exit: () => {},
      }),
    ).rejects.toThrow("stdout broken");

    const origConsoleLog = console.log;
    const listStdout: string[] = [];
    console.log = (msg: string) => {
      listStdout.push(msg);
    };
    const subSignals = createMemorySignalSource();
    const subOutput = createBufferOutput();
    const subExitCodes: number[] = [];
    try {
      let resolveSubExited!: () => void;
      const subExited = new Promise<void>((resolve) => {
        resolveSubExited = resolve;
      });
      const cliPromise = runCli(["bun", "devtools", "lighthouse", "list"], {
        signals: subSignals,
        output: subOutput,
        exit: (code) => {
          subExitCodes.push(code);
          resolveSubExited();
        },
      });
      subSignals.emit("SIGINT");
      await Promise.all([cliPromise, subExited]);
      expect(listStdout.join("\n")).not.toContain("Usage: devtools [options]");
      expect(subExitCodes).toEqual([130]);
      expect(subSignals.listenerCount("SIGINT")).toBe(0);
    } finally {
      console.log = origConsoleLog;
    }

    const webSignals = createMemorySignalSource();
    const webOutput = createBufferOutput();
    const webExitCodes: number[] = [];
    let resolveWebExited!: () => void;
    const webExited = new Promise<void>((resolve) => {
      resolveWebExited = resolve;
    });
    await runCli(
      ["bun", "devtools", "web", "--port", "0", "--host", "127.0.0.1"],
      {
        signals: webSignals,
        output: webOutput,
        exit: (code) => {
          webExitCodes.push(code);
          resolveWebExited();
        },
      },
    );
    // Outer CLI listener was detached onDaemonStarted; only daemon's listener remains
    expect(webSignals.listenerCount("SIGINT")).toBe(1);
    expect(webSignals.listenerCount("SIGTERM")).toBe(1);
    webSignals.emit("SIGTERM");
    await webExited;
    expect(webExitCodes).toEqual([0]);
    expect(webSignals.listenerCount("SIGTERM")).toBe(0);
  });

  test("createLazyLighthouseStore dynamically opens, replaces, and disposes SQLite handles", async () => {
    const controller = createLazyLighthouseStore();
    await controller.closeStore();
    const store1 = await controller.openStore({
      env: { DEVTOOLS_DB_PATH: ":memory:" },
    });
    expect(await store1.listRuns()).toEqual([]);

    // Same target path reuses the single active DB handle without closing it
    const storeSame = await controller.openStore({
      env: { DEVTOOLS_DB_PATH: ":memory:" },
    });
    expect(await storeSame.listRuns()).toEqual([]);
    expect(await store1.listRuns()).toEqual([]);

    // Different target path disposes the prior DB handle
    const store2 = await controller.openStore({
      env: { DEVTOOLS_DB_PATH: "/tmp/devtools-lazy-replace-unused.db" },
    });
    expect(await store2.listRuns()).toEqual([]);
    await expect(store1.listRuns()).rejects.toThrow(
      "Database handle is closed",
    );

    await controller.closeStore();
    await expect(store2.listRuns()).rejects.toThrow(
      "Database handle is closed",
    );
    await controller.closeStore();
  });

  test("createLazyLighthouseStore reuses preflight ManagedDatabase when DEVTOOLS_DB_PATH is a symlink", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-lazy-symlink-"));
    try {
      const realPath = join(tmpDir, "real.db");
      const linkPath = join(tmpDir, "link.db");
      writeFileSync(realPath, "");
      symlinkSync(realPath, linkPath);
      const canonicalPath = realpathSync(realPath);

      const controller = createLazyLighthouseStore({
        DEVTOOLS_DB_PATH: linkPath,
      });
      try {
        const preflightDb = await controller.openDbService({
          path: canonicalPath,
          env: { DEVTOOLS_DB_PATH: linkPath },
        });
        const store = await controller.openStore({
          env: { DEVTOOLS_DB_PATH: linkPath },
        });
        expect(controller.getActiveDb()).toBe(preflightDb);
        expect(store.dbPath).toBe(canonicalPath);
        expect(await store.listRuns()).toEqual([]);
      } finally {
        await controller.closeStore();
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("runWebCommand disposes borrowed preflight DB on early config and port-conflict exits", async () => {
    const configEvents: string[] = [];
    const configResult = await runWebCommand(
      { env: { PORT: "99999" } },
      {
        output: createBufferOutput(),
        disposeDb: async () => {
          configEvents.push("disposeDb");
        },
        exit: (code) => {
          configEvents.push(`exit:${code}`);
        },
      },
    );
    expect(configResult).toBeUndefined();
    expect(configEvents).toEqual(["disposeDb", "exit:1"]);

    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const conflictEvents: string[] = [];
    try {
      const conflictResult = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => false,
          output: createBufferOutput(),
          disposeDb: async () => {
            conflictEvents.push("disposeDb");
          },
          exit: (code) => {
            conflictEvents.push(`exit:${code}`);
          },
        },
      );
      expect(conflictResult).toBeUndefined();
      expect(conflictEvents).toEqual(["disposeDb", "exit:1"]);
    } finally {
      await blocker.stop(true);
    }
  });

  test("executeCliMain and bin/devtools.js respect import.meta.main guard and fatal catch seam", async () => {
    // @ts-expect-error Executable JS wrapper script intentionally has no TypeScript declaration file.
    await import("../bin/devtools.js");
    expect(executeCliMain(false)).toBeUndefined();

    const okOutput = createBufferOutput();
    const okExitCodes: number[] = [];
    await executeCliMain(true, {
      argv: ["bun", "devtools"],
      signals: createMemorySignalSource(),
      output: okOutput,
      exit: (code) => {
        okExitCodes.push(code);
      },
    });
    expect(okOutput.stdout.join("\n")).toContain("Usage: devtools");
    expect(okExitCodes).toEqual([]);

    const fatalStderr: string[] = [];
    const fatalExitCodes: number[] = [];
    await executeCliMain(true, {
      argv: ["bun", "devtools"],
      signals: createMemorySignalSource(),
      output: {
        writeStdout: () => {
          throw new Error("fatal cli boom");
        },
        writeStderr: (msg) => {
          fatalStderr.push(msg);
        },
      },
      exit: (code) => {
        fatalExitCodes.push(code);
      },
    });
    expect(fatalStderr.join("\n")).toContain("fatal cli boom");
    expect(fatalExitCodes).toEqual([1]);
  });

  test("registerWebCommand dispatches parsed options and env seam to injected runWebCommand seam", async () => {
    const defaultProgram = new Command();
    expect(registerWebCommand(defaultProgram, { exit: () => {} }).name()).toBe(
      "web",
    );

    const program = new Command();
    const env = { PORT: "4123" };
    const output = createBufferOutput();
    const controller = new AbortController();
    const calls: Array<{
      opts?: {
        port?: number;
        host?: string;
        staticDir?: string;
        env?: Record<string, string | undefined>;
      };
      output?: unknown;
      signal?: AbortSignal;
    }> = [];
    const webCmd = registerWebCommand(program, {
      env,
      output,
      signal: controller.signal,
      exit: () => {},
      runWebCommand: async (opts, deps) => {
        calls.push({ opts, output: deps.output, signal: deps.signal });
        return undefined;
      },
    });

    await program.parseAsync(
      [
        "web",
        "--port",
        "4123",
        "--host",
        "127.0.0.1",
        "--static-dir",
        "/tmp/w",
      ],
      { from: "user" },
    );
    expect(calls).toEqual([
      {
        opts: { port: 4123, host: "127.0.0.1", staticDir: "/tmp/w", env },
        output,
        signal: controller.signal,
      },
    ]);

    calls.length = 0;
    const explicitEnv = { PORT: "4999" };
    webCmd.hook("preAction", () => {
      webCmd.setOptionValue("env", explicitEnv);
    });
    await program.parseAsync(["web", "--port", "4999"], { from: "user" });
    expect(calls).toEqual([
      {
        opts: {
          port: 4999,
          env: explicitEnv,
        },
        output,
        signal: controller.signal,
      },
    ]);
  });

  test("runWebCommand invokes injected exit(1) without calling process.exit on rejected conflict", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      routes: { "/": new Response("occupied") },
    });
    const output = createBufferOutput();
    const exitCodes: number[] = [];
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as never,
    );

    try {
      const result = await runWebCommand(
        { port: blocker.port ?? 0, host: "127.0.0.1" },
        {
          confirm: async () => false,
          output,
          exit: (code) => {
            exitCodes.push(code);
          },
        },
      );
      expect(result).toBeUndefined();
      expect(exitCodes).toEqual([1]);
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
      await blocker.stop(true);
    }
  });

  test("runCli propagates output capture, deferred teardown, and single exit to nested subcommands", async () => {
    const events: string[] = [];
    const origCreateLazy = programModule.createLazyLighthouseStore;
    const storeSpy = spyOn(
      programModule,
      "createLazyLighthouseStore",
    ).mockImplementation((env) => {
      const inner = origCreateLazy(env);
      return {
        ...inner,
        closeStore: async () => {
          await inner.closeStore();
          events.push("closeStore");
        },
      };
    });
    const processExitSpy = spyOn(process, "exit").mockImplementation(((
      code?: number,
    ) => {
      events.push(`process.exit:${code}`);
      return undefined;
    }) as never);

    try {
      const helpOutput = createBufferOutput();
      await runCli(["bun", "devtools", "lighthouse", "--help"], {
        signals: createMemorySignalSource(),
        output: helpOutput,
        exit: (code) => {
          events.push(`exit:${code}`);
        },
      });
      expect(events).toEqual(["closeStore", "exit:0"]);
      expect(helpOutput.stdout.join("\n")).toContain(
        "Usage: devtools lighthouse",
      );
      expect(helpOutput.stderr.join("\n")).toBe("");
      expect(processExitSpy).not.toHaveBeenCalled();

      events.length = 0;
      const errOutput = createBufferOutput();
      await runCli(["bun", "devtools", "browser", "status", "--unknown-flag"], {
        signals: createMemorySignalSource(),
        output: errOutput,
        exit: (code) => {
          events.push(`exit:${code}`);
        },
      });
      expect(events).toEqual(["closeStore", "exit:1"]);
      expect(errOutput.stderr.join("\n")).toContain(
        "unknown option '--unknown-flag'",
      );
      expect(processExitSpy).not.toHaveBeenCalled();
    } finally {
      processExitSpy.mockRestore();
      storeSpy.mockRestore();
    }
  });

  test("standalone createProgram preflight throws CommanderError without calling process.exit", async () => {
    const tmpDir = mkdtempSync(
      join(tmpdir(), "devtools-cli-standalone-preflight-"),
    );
    const dbPath = join(tmpDir, "corrupt.db");
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as never,
    );
    const consoleErrSpy = spyOn(console, "error").mockImplementation(() => {});

    try {
      writeFileSync(dbPath, "corrupted bytes");
      const program = createProgram({ env: { DEVTOOLS_DB_PATH: dbPath } });
      let caught: unknown;
      try {
        await program.parseAsync(["node", "devtools", "lighthouse", "list"]);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(CommanderError);
      expect((caught as CommanderError).code).toBe("DATABASE_PREFLIGHT_FAILED");
      expect((caught as CommanderError).exitCode).toBe(1);
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      consoleErrSpy.mockRestore();
      exitSpy.mockRestore();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("runCli and executeCliMain fall back to process.exit when deps is omitted", async () => {
    const origArgv = process.argv;
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as never,
    );
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation(
      () => true,
    );

    try {
      await runCli(["bun", "devtools", "--unknown-flag"]);
      expect(exitSpy).toHaveBeenCalledTimes(1);
      expect(exitSpy).toHaveBeenCalledWith(1);

      exitSpy.mockClear();
      process.argv = ["bun", "devtools", "--unknown-flag"];
      await executeCliMain(true);
      expect(exitSpy).toHaveBeenCalledTimes(1);
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      process.argv = origArgv;
      stderrSpy.mockRestore();
      exitSpy.mockRestore();
    }
  });

  test("runCli runs deferred teardown before process.exit on Commander and preflight errors when deps.exit is omitted", async () => {
    const events: string[] = [];
    const origCreateLazy = programModule.createLazyLighthouseStore;
    const storeSpy = spyOn(
      programModule,
      "createLazyLighthouseStore",
    ).mockImplementation((env) => {
      const inner = origCreateLazy(env);
      return {
        ...inner,
        closeStore: async () => {
          await inner.closeStore();
          events.push("closeStore");
        },
      };
    });
    const exitSpy = spyOn(process, "exit").mockImplementation(((
      code?: number,
    ) => {
      events.push(`process.exit:${code}`);
      return undefined;
    }) as never);

    try {
      await runCli(["bun", "devtools", "--help"], {
        signals: createMemorySignalSource(),
        output: createBufferOutput(),
      });
      expect(events).toEqual(["closeStore", "process.exit:0"]);

      events.length = 0;
      await runCli(["bun", "devtools", "--unknown-flag"], {
        signals: createMemorySignalSource(),
        output: createBufferOutput(),
      });
      expect(events).toEqual(["closeStore", "process.exit:1"]);
    } finally {
      exitSpy.mockRestore();
      storeSpy.mockRestore();
    }

    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-preflight-exit-"));
    const dbPath = join(tmpDir, "corrupt.db");
    try {
      const corruptDb = new BunSqliteDatabase(dbPath, { create: true });
      corruptDb.exec("CREATE TABLE unrelated_table (id INTEGER PRIMARY KEY)");
      corruptDb.close(true);

      const preflightEvents: string[] = [];
      const preflightStoreSpy = spyOn(
        programModule,
        "createLazyLighthouseStore",
      ).mockImplementation((env) => {
        const inner = origCreateLazy(env);
        return {
          ...inner,
          closeStore: async () => {
            await inner.closeStore();
            preflightEvents.push("closeStore");
          },
        };
      });
      const preflightExitSpy = spyOn(process, "exit").mockImplementation(((
        code?: number,
      ) => {
        preflightEvents.push(`process.exit:${code}`);
        return undefined;
      }) as never);

      try {
        await runCli(["bun", "devtools", "lighthouse", "list"], {
          env: { DEVTOOLS_DB_PATH: dbPath },
          signals: createMemorySignalSource(),
          output: createBufferOutput(),
        });
        expect(preflightEvents).toEqual(["closeStore", "process.exit:1"]);
      } finally {
        preflightExitSpy.mockRestore();
        preflightStoreSpy.mockRestore();
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("createProgram forwards update errors to output.writeStderr and calls exit(1)", async () => {
    const output = createBufferOutput();
    const exitCodes: number[] = [];
    const program = createProgram({
      output,
      exit: (code = 1) => {
        exitCodes.push(code);
      },
      env: {},
    });

    await program.parseAsync(["update"], { from: "user" });
    expect(exitCodes).toEqual([1]);
    expect(output.stderr.join("\n")).toContain("standalone");
  });

  test("runCli awaits DB disposal before exiting on non-zero Lighthouse command exits", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-dispose-exit-"));
    const dbPath = join(tmpDir, "devtools.db");
    const seed = new BunSqliteDatabase(dbPath, { create: true });
    await Effect.runPromise(
      initializeBaselineSchema(seed).pipe(Effect.provide(BunDbPlatformLayer)),
    );
    seed.close(true);

    const events: string[] = [];
    const origCreateLazy = programModule.createLazyLighthouseStore;
    const storeSpy = spyOn(
      programModule,
      "createLazyLighthouseStore",
    ).mockImplementation((env) => {
      const inner = origCreateLazy(env);
      return {
        ...inner,
        closeStore: async () => {
          await inner.closeStore();
          events.push("closeStore");
        },
      };
    });

    try {
      await runCli(
        ["bun", "devtools", "lighthouse", "diff", "missing1", "missing2"],
        {
          env: { DEVTOOLS_DB_PATH: dbPath },
          signals: createMemorySignalSource(),
          output: createBufferOutput(),
          exit: (code = 1) => {
            expect(existsSync(`${dbPath}-wal`)).toBe(false);
            expect(existsSync(`${dbPath}-shm`)).toBe(false);
            events.push(`exit:${code}`);
          },
        },
      );
      expect(events).toEqual(["closeStore", "exit:1"]);

      // Also verify process.exit fallback runs only after closeStore when deps.exit is omitted.
      const fallbackEvents: string[] = [];
      storeSpy.mockImplementation((env) => {
        const inner = origCreateLazy(env);
        return {
          ...inner,
          closeStore: async () => {
            await inner.closeStore();
            fallbackEvents.push("closeStore");
          },
        };
      });
      const exitSpy = spyOn(process, "exit").mockImplementation(((
        code?: number,
      ) => {
        fallbackEvents.push(`process.exit:${code}`);
        return undefined;
      }) as never);
      try {
        await runCli(
          ["bun", "devtools", "lighthouse", "diff", "missing1", "missing2"],
          {
            env: { DEVTOOLS_DB_PATH: dbPath },
            signals: createMemorySignalSource(),
            output: createBufferOutput(),
          },
        );
        expect(fallbackEvents).toEqual(["closeStore", "process.exit:1"]);
      } finally {
        exitSpy.mockRestore();
      }
    } finally {
      storeSpy.mockRestore();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("standalone createProgram default exit throws CommanderError on non-zero exit and returns normally on 0", async () => {
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as never,
    );
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-default-exit-"));
    try {
      const failOutput = createBufferOutput();
      const failProgram = createProgram({ output: failOutput, env: {} });
      let caught: unknown;
      try {
        await failProgram.parseAsync([
          "node",
          "devtools",
          "browser",
          "status",
          "--chrome-path",
          "/nonexistent-path",
        ]);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(CommanderError);
      expect((caught as CommanderError).exitCode).toBe(1);
      expect((caught as CommanderError).code).toBe("COMMAND_EXIT");
      expect((caught as CommanderError).message).toBe(
        "Command exited with code 1",
      );
      expect(failOutput.stderr.join("\n")).toContain("/nonexistent-path");
      expect(exitSpy).not.toHaveBeenCalled();

      const reportPath = join(tmpDir, "report.html");
      writeFileSync(reportPath, "<html></html>");
      const notUsed = async () => {
        throw new Error("not used");
      };
      const okOutput = createBufferOutput();
      const okProgram = createProgram({
        output: okOutput,
        env: { CI: "true" },
        preflightDb: false,
        openStore: () => ({
          dbPath: ":memory:",
          resolveArtifactsDir: async () => tmpDir,
          ensureReady: async () => {},
          insertRun: notUsed,
          listRuns: async () => [],
          listRunsWithTotal: async () => ({ runs: [], total: 0 }),
          getRun: async () => ({ htmlReportPath: reportPath }) as never,
          findPreviousRun: async () => null,
          diffRuns: notUsed,
          resolveReportHtmlPath: notUsed,
          persistBatch: notUsed,
          runAudit: notUsed,
        }),
      });
      await expect(
        okProgram.parseAsync(["node", "devtools", "lighthouse", "open", "r1"]),
      ).resolves.toBeDefined();
      expect(okOutput.stdout.join("\n")).toContain(`file://${reportPath}`);
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("standalone createProgram disposes fallbackStore when parseAsync rejects on non-zero exit", async () => {
    const tmpDir = mkdtempSync(
      join(tmpdir(), "devtools-cli-standalone-dispose-"),
    );
    const dbPath = join(tmpDir, "devtools.db");
    const seed = new BunSqliteDatabase(dbPath, { create: true });
    await Effect.runPromise(
      initializeBaselineSchema(seed).pipe(Effect.provide(BunDbPlatformLayer)),
    );
    seed.close(true);

    let closeStoreCalls = 0;
    let activeDbAtClose = false;
    let walExistedBeforeClose = false;
    let shmExistedBeforeClose = false;
    const origCreateLazy = programModule.createLazyLighthouseStore;
    const storeSpy = spyOn(
      programModule,
      "createLazyLighthouseStore",
    ).mockImplementation((env) => {
      const inner = origCreateLazy(env);
      return {
        ...inner,
        closeStore: async () => {
          closeStoreCalls += 1;
          activeDbAtClose = inner.getActiveDb() !== undefined;
          walExistedBeforeClose = existsSync(`${dbPath}-wal`);
          shmExistedBeforeClose = existsSync(`${dbPath}-shm`);
          await inner.closeStore();
        },
      };
    });
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as never,
    );

    try {
      const program = createProgram({
        output: createBufferOutput(),
        env: { DEVTOOLS_DB_PATH: dbPath },
      });
      let caught: unknown;
      try {
        await program.parseAsync([
          "node",
          "devtools",
          "lighthouse",
          "diff",
          "missing1",
          "missing2",
        ]);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(CommanderError);
      expect((caught as CommanderError).exitCode).toBe(1);
      expect((caught as CommanderError).code).toBe("COMMAND_EXIT");
      expect(closeStoreCalls).toBe(1);
      expect(activeDbAtClose).toBe(true);
      expect(walExistedBeforeClose).toBe(true);
      expect(shmExistedBeforeClose).toBe(true);
      expect(existsSync(`${dbPath}-wal`)).toBe(false);
      expect(existsSync(`${dbPath}-shm`)).toBe(false);
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
      storeSpy.mockRestore();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
