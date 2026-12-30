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
import { APP_VERSION } from "@devtools/core";
import {
  createBufferOutput,
  createMemorySignalSource,
} from "@devtools/core/node";
import { BunDbPlatformLayer, initializeBaselineSchema } from "@devtools/db";
import { BunServices } from "@effect/platform-bun";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stdio from "effect/Stdio";
import * as Terminal from "effect/Terminal";
import * as TestConsole from "effect/testing/TestConsole";
import { executeCliMain, runCli, runCliEffect } from "../src/app";
import * as programModule from "../src/app/program";
import { createLazyLighthouseStoreEffect } from "../src/app/program";
import { runWebCommand } from "../src/commands/web";

describe("CLI Program Configuration & Seam Tests (Unit)", () => {
  test("runCli exposes web command options and metadata", async () => {
    const versionOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "--version"], {
        env: { NO_COLOR: "1" },
        output: versionOut,
      }),
    ).toBe(0);
    expect(versionOut.stdout.join("\n").trim()).toBe(APP_VERSION);

    const webHelpOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "web", "--help"], {
        env: { NO_COLOR: "1" },
        output: webHelpOut,
      }),
    ).toBe(0);
    const webHelp = webHelpOut.stdout.join("\n");
    expect(webHelp).toContain("--port");
    expect(webHelp).toContain("--host");
    expect(webHelp).toContain("--static-dir");
  });

  test("runCli parses web options and rejects invalid port argument before preflight", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["bun", "devtools", "web", "--port", "4000abc"],
      {
        env: { NO_COLOR: "1" },
        output,
      },
    );
    expect(exitCode).toBe(1);
    expect(output.stderr.join("\n")).toContain(
      'Invalid value for flag --port: "4000abc"',
    );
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

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          confirm: async () => false,
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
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

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => true,
          output,
        },
      );
      expect(outcome.exitCode).toBe(0);
      expect(outcome.instance).toBeDefined();
      expect(outcome.instance?.port).not.toBe(occupiedPort);
      expect(output.stdout.join("\n")).toContain(
        `DevTools daemon listening on http://127.0.0.1:${outcome.instance?.port}`,
      );
      await outcome.instance?.stop();
    } finally {
      await blocker.stop(true);
    }
  });

  test("runCli registers shutdown handler, logs to stderr on signal, and exits 0 cleanly", async () => {
    const signals = createMemorySignalSource();
    const output = createBufferOutput();

    const cliPromise = runCli(
      ["bun", "devtools", "web", "--port", "0", "--host", "127.0.0.1"],
      {
        env: { NO_COLOR: "1" },
        signals,
        output,
      },
    );

    const deadline = Date.now() + 5000;
    while (
      Date.now() < deadline &&
      !output.stdout.join("\n").includes("DevTools daemon listening on")
    ) {
      await Bun.sleep(10);
    }
    expect(output.stdout.join("\n")).toContain(
      "DevTools daemon listening on http://127.0.0.1:",
    );
    expect(signals.listenerCount("SIGINT")).toBe(1);
    expect(signals.listenerCount("SIGTERM")).toBe(1);

    signals.emit("SIGTERM");
    const exitCode = await cliPromise;
    expect(output.stderr.join("\n")).toContain(
      "Received SIGTERM. Shutting down",
    );
    expect(exitCode).toBe(0);
    expect(signals.listenerCount("SIGTERM")).toBe(0);
  });

  test("runWebCommand does not attach process signal handlers when stopped programmatically", async () => {
    const beforeSigint = process.listenerCount("SIGINT");
    const beforeSigterm = process.listenerCount("SIGTERM");
    const output = createBufferOutput();
    const outcome = await runWebCommand(
      { port: 0, host: "127.0.0.1" },
      { output },
    );
    expect(outcome.exitCode).toBe(0);
    expect(outcome.instance).toBeDefined();
    expect(process.listenerCount("SIGINT")).toBe(beforeSigint);
    expect(process.listenerCount("SIGTERM")).toBe(beforeSigterm);
    await outcome.instance?.stop();
  });

  test("runWebCommand resolves configuration through options.env seam without reading global process.env", async () => {
    const output = createBufferOutput();
    const outcome = await runWebCommand(
      {
        env: {
          PORT: "0",
          HOST: "127.0.0.1",
          NODE_ENV: "test",
        },
      },
      { output },
    );
    expect(outcome.exitCode).toBe(0);
    expect(outcome.instance).toBeDefined();
    expect(outcome.instance?.hostname).toBe("127.0.0.1");
    await outcome.instance?.stop();
  });

  test("runWebCommand logs actionable config errors and returns exitCode 1", async () => {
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
      const output = createBufferOutput();
      const outcome = await runWebCommand(testCase.options, { output });
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(testCase.expected);
    }
  });

  test("runWebCommand returns exitCode 1 on port conflict when user declines", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => false,
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain("Aborted server start.");
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns exitCode 1 when interactive prompt throws", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => {
            throw new Error("terminal aborted");
          },
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(
        "Error: Interactive port conflict prompt failed: terminal aborted",
      );
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand treats QuitError and aborted signal during port prompt as exitCode 130", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;

    try {
      const outputA = createBufferOutput();
      const outcomeA = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          confirm: async () => {
            throw Object.assign(new Error("User force closed the prompt"), {
              _tag: "QuitError",
            });
          },
          output: outputA,
        },
      );
      expect(outcomeA.instance).toBeUndefined();
      expect(outputA.stderr).toEqual([]);
      expect(outcomeA.exitCode).toBe(130);

      const outputB = createBufferOutput();
      const controller = new AbortController();
      const outcomeB = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          signal: controller.signal,
          confirm: async () => {
            controller.abort(new Error("Received SIGINT"));
            throw new Error("prompt closed");
          },
          output: outputB,
        },
      );
      expect(outcomeB.instance).toBeUndefined();
      expect(outputB.stderr).toEqual([]);
      expect(outcomeB.exitCode).toBe(130);
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns exitCode 1 on port conflict in non-interactive mode", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => false,
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(
        `Port ${occupiedPort} is already in use`,
      );
    } finally {
      await blocker.stop(true);
    }
  });

  test("runCliEffect guards Prompt.Confirm behind TTY flags and handles QuitError as 130", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;

    try {
      const nonTtyOut = createBufferOutput();
      const nonTtyLayer = Layer.mergeAll(
        BunServices.layer,
        Stdio.layerTest({}),
        TestConsole.layer,
      );
      const nonTtyCode = await Effect.runPromise(
        runCliEffect(
          ["web", "--port", String(occupiedPort), "--host", "127.0.0.1"],
          {
            env: { NO_COLOR: "1" },
            output: nonTtyOut,
            isStdinTTY: false,
            isStdoutTTY: false,
            isStderrTTY: false,
          },
        ).pipe(Effect.provide(nonTtyLayer)),
      );
      expect(nonTtyCode).toBe(1);
      expect(nonTtyOut.stderr.join("\n")).toContain(
        `Port ${occupiedPort} is already in use`,
      );

      const quitTerminal = Terminal.make({
        columns: Effect.succeed(80),
        rows: Effect.succeed(24),
        size: Effect.die("unused"),
        readInput: Effect.gen(function* () {
          const queue = yield* Queue.unbounded<
            Terminal.UserInput,
            Cause.Done
          >();
          yield* Queue.end(queue);
          return queue;
        }),
        readLine: Effect.fail(new Terminal.QuitError()),
        display: () => Effect.void,
      });
      const ttyLayer = Layer.mergeAll(
        BunServices.layer,
        Stdio.layerTest({}),
        TestConsole.layer,
        Layer.succeed(Terminal.Terminal, quitTerminal),
      );
      const ttyOut = createBufferOutput();
      const ttyCode = await Effect.runPromise(
        runCliEffect(
          ["web", "--port", String(occupiedPort), "--host", "127.0.0.1"],
          {
            env: { NO_COLOR: "1" },
            output: ttyOut,
            isStdinTTY: true,
            isStdoutTTY: true,
            isStderrTTY: true,
          },
        ).pipe(Effect.provide(ttyLayer)),
      );
      expect(ttyCode).toBe(130);
    } finally {
      await blocker.stop(true);
    }
  });

  test("runWebCommand returns exitCode 1 when no port available in range", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const output = createBufferOutput();

    try {
      const outcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          findNextAvailablePort: () => null,
          output,
        },
      );
      expect(outcome.instance).toBeUndefined();
      expect(outcome.exitCode).toBe(1);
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
    const fakeDb = { path: ":memory:" } as never;

    const outcome = await runWebCommand(
      { port: 0, host: "127.0.0.1" },
      {
        output,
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
    expect(outcome.exitCode).toBe(0);
    expect(outcome.instance).toBeDefined();
    await outcome.instance?.stop();
    expect(order).toEqual(["stopDaemon", "disposeDb"]);
  });

  test("runWebCommand returns exitCode 1 when startDaemon throws", async () => {
    const output = createBufferOutput();

    const outcome = await runWebCommand(
      { port: 0, staticDir: "/path/that/does/not/exist/at/all" },
      { output },
    );
    expect(outcome.instance).toBeUndefined();
    expect(outcome.exitCode).toBe(1);
    expect(output.stderr.join("\n")).toContain(
      "Static assets directory not found",
    );
  });

  test("runCli dispatches help, flag errors, and subcommands via deps seams without calling process.exit", async () => {
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as never,
    );
    try {
      const noArgSignals = createMemorySignalSource();
      const noArgOutput = createBufferOutput();
      expect(
        await runCli(["bun", "devtools"], {
          env: { NO_COLOR: "1" },
          signals: noArgSignals,
          output: noArgOutput,
        }),
      ).toBe(0);
      expect(noArgOutput.stdout.join("\n")).toContain("USAGE");
      expect(noArgOutput.stdout.join("\n")).toContain("COMMANDS");
      expect(noArgSignals.listenerCount("SIGINT")).toBe(0);
      expect(noArgSignals.listenerCount("SIGTERM")).toBe(0);

      const helpSignals = createMemorySignalSource();
      const helpOutput = createBufferOutput();
      expect(
        await runCli(["bun", "devtools", "--help"], {
          env: { NO_COLOR: "1" },
          signals: helpSignals,
          output: helpOutput,
        }),
      ).toBe(0);
      expect(helpOutput.stdout.join("\n")).toContain("USAGE");
      expect(helpOutput.stdout.join("\n")).toContain("devtools");

      const errSignals = createMemorySignalSource();
      const errOutput = createBufferOutput();
      expect(
        await runCli(["bun", "devtools", "--unknown-flag"], {
          env: { NO_COLOR: "1" },
          signals: errSignals,
          output: errOutput,
        }),
      ).toBe(1);
      expect(errOutput.stderr.join("\n")).toContain("Unrecognized flag");

      expect(
        await runCli(["bun", "devtools"], {
          env: { NO_COLOR: "1" },
          signals: createMemorySignalSource(),
          output: {
            writeStdout: () => {
              throw new Error("stdout broken");
            },
            writeStderr: () => {},
          },
        }),
      ).toBe(1);

      // root --version / -V prints version only; update --version 0.2.0 exits 1
      const versionOut = createBufferOutput();
      expect(
        await runCli(["bun", "devtools", "-V"], {
          env: { NO_COLOR: "1" },
          output: versionOut,
        }),
      ).toBe(0);
      expect(versionOut.stdout.join("\n").trim()).toBe(APP_VERSION);

      const updateVerOut = createBufferOutput();
      expect(
        await runCli(["bun", "devtools", "update", "--version", "0.2.0"], {
          env: { NO_COLOR: "1" },
          output: updateVerOut,
        }),
      ).toBe(1);

      // --wizard is disabled via CliConfig.layer
      const wizardOut = createBufferOutput();
      expect(
        await runCli(["bun", "devtools", "--wizard"], {
          env: { NO_COLOR: "1" },
          output: wizardOut,
        }),
      ).toBe(1);

      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
    }
  });

  test("runCli forwards --log-level debug to stderr observability without corrupting --json stdout", async () => {
    const output = createBufferOutput();
    const code = await runCli(
      [
        "bun",
        "devtools",
        "--log-level",
        "debug",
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

  test("createLazyLighthouseStoreEffect dynamically opens, replaces, and disposes SQLite handles", async () => {
    const controller = createLazyLighthouseStoreEffect({});
    await controller.closeStore();
    const store1 = await controller.openStore({
      env: { DEVTOOLS_DB_PATH: ":memory:" },
    });
    expect(await store1.listRuns()).toEqual([]);

    const storeSame = await controller.openStore({
      env: { DEVTOOLS_DB_PATH: ":memory:" },
    });
    expect(await storeSame.listRuns()).toEqual([]);
    expect(await store1.listRuns()).toEqual([]);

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

  test("createLazyLighthouseStoreEffect reuses preflight ManagedDatabase when DEVTOOLS_DB_PATH is a symlink", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-lazy-symlink-"));
    try {
      const realPath = join(tmpDir, "real.db");
      const linkPath = join(tmpDir, "link.db");
      writeFileSync(realPath, "");
      symlinkSync(realPath, linkPath);
      const canonicalPath = realpathSync(realPath);

      const controller = createLazyLighthouseStoreEffect({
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
    const configOutcome = await runWebCommand(
      { env: { PORT: "99999" } },
      {
        output: createBufferOutput(),
        disposeDb: async () => {
          configEvents.push("disposeDb");
        },
      },
    );
    expect(configOutcome.instance).toBeUndefined();
    expect(configOutcome.exitCode).toBe(1);
    expect(configEvents).toEqual(["disposeDb"]);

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
      const conflictOutcome = await runWebCommand(
        { port: occupiedPort, host: "127.0.0.1" },
        {
          isInteractive: () => false,
          output: createBufferOutput(),
          disposeDb: async () => {
            conflictEvents.push("disposeDb");
          },
        },
      );
      expect(conflictOutcome.instance).toBeUndefined();
      expect(conflictOutcome.exitCode).toBe(1);
      expect(conflictEvents).toEqual(["disposeDb"]);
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
      env: { NO_COLOR: "1" },
      exit: (code) => {
        okExitCodes.push(code);
      },
    });
    expect(okOutput.stdout.join("\n")).toContain("USAGE");
    expect(okExitCodes).toEqual([0]);

    const fatalOutput = createBufferOutput();
    const fatalExitCodes: number[] = [];
    await executeCliMain(true, {
      argv: ["bun", "devtools"],
      signals: createMemorySignalSource(),
      output: {
        writeStdout: () => {
          throw new Error("stdout broken");
        },
        writeStderr: (msg) => {
          fatalOutput.writeStderr(msg);
        },
      },
      env: { NO_COLOR: "1" },
      exit: (code) => {
        fatalExitCodes.push(code);
      },
    });
    expect(fatalExitCodes).toEqual([1]);
  });

  test("runCli runs deferred store teardown before returning on help, parse errors, and preflight errors", async () => {
    const events: string[] = [];
    const origCreateLazy = programModule.createLazyLighthouseStoreEffect;
    const storeSpy = spyOn(
      programModule,
      "createLazyLighthouseStoreEffect",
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
      const helpOutput = createBufferOutput();
      const helpCode = await runCli(
        ["bun", "devtools", "lighthouse", "--help"],
        {
          env: { NO_COLOR: "1" },
          signals: createMemorySignalSource(),
          output: helpOutput,
        },
      );
      expect(helpCode).toBe(0);
      expect(events).toEqual(["closeStore"]);
      expect(helpOutput.stdout.join("\n")).toContain("devtools lighthouse");
      expect(helpOutput.stderr.join("\n")).toBe("");

      events.length = 0;
      const errOutput = createBufferOutput();
      const errCode = await runCli(
        ["bun", "devtools", "browser", "status", "--unknown-flag"],
        {
          env: { NO_COLOR: "1" },
          signals: createMemorySignalSource(),
          output: errOutput,
        },
      );
      expect(errCode).toBe(1);
      expect(events).toEqual(["closeStore"]);
      expect(errOutput.stderr.join("\n")).toContain("Unrecognized flag");

      const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-dispose-exit-"));
      const dbPath = join(tmpDir, "devtools.db");
      try {
        const seed = new BunSqliteDatabase(dbPath, { create: true });
        await Effect.runPromise(
          initializeBaselineSchema(seed).pipe(
            Effect.provide(BunDbPlatformLayer),
          ),
        );
        seed.close(true);

        events.length = 0;
        const diffCode = await runCli(
          ["bun", "devtools", "lighthouse", "diff", "missing1", "missing2"],
          {
            env: { DEVTOOLS_DB_PATH: dbPath, NO_COLOR: "1" },
            signals: createMemorySignalSource(),
            output: createBufferOutput(),
          },
        );
        expect(diffCode).toBe(1);
        expect(events).toEqual(["closeStore"]);
        expect(existsSync(`${dbPath}-wal`)).toBe(false);
        expect(existsSync(`${dbPath}-shm`)).toBe(false);
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    } finally {
      storeSpy.mockRestore();
    }
  });

  test("runCli forwards update errors to output.writeStderr and returns 1", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(["bun", "devtools", "update"], {
      output,
      env: { NO_COLOR: "1" },
    });
    expect(exitCode).toBe(1);
    expect(output.stderr.join("\n")).toContain("standalone");
  });

  test("executeCliMain uses second-signal force exit via injected exit port", async () => {
    const signals = createMemorySignalSource();
    const output = createBufferOutput();
    const exits: number[] = [];

    const mainPromise = executeCliMain(true, {
      argv: ["bun", "devtools", "web", "--port", "0", "--host", "127.0.0.1"],
      signals,
      output,
      env: { NO_COLOR: "1" },
      exit: (code) => {
        exits.push(code);
      },
    });

    const deadline = Date.now() + 5000;
    while (
      Date.now() < deadline &&
      !output.stdout.join("\n").includes("DevTools daemon listening on")
    ) {
      await Bun.sleep(10);
    }

    signals.emit("SIGINT");
    signals.emit("SIGTERM");
    const code = await mainPromise;
    expect(exits).toContain(143);
    expect(code).toBe(0);
  });

  test("runCliEffect covers external signal abort, daemon teardown error, and validation edge cases", async () => {
    // Already-aborted external signal
    const abortedAc = new AbortController();
    abortedAc.abort(new Error("pre-aborted"));
    const abortedOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "browser", "status", "--json"], {
        env: { NO_COLOR: "1" },
        signal: abortedAc.signal,
        output: abortedOut,
      }),
    ).toBe(130);

    // Non-aborted external signal attaches and detaches cleanly
    const liveAc = new AbortController();
    expect(
      await runCli(["bun", "devtools", "--help"], {
        env: { NO_COLOR: "1" },
        signal: liveAc.signal,
        output: createBufferOutput(),
      }),
    ).toBe(0);

    // Invalid DEVTOOLS_LOG_LEVEL and DEVTOOLS_LOG_FORMAT emit formatted stderr errors on non-preflight commands
    const badLogOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "browser", "status", "--json"], {
        env: { NO_COLOR: "1", DEVTOOLS_LOG_LEVEL: "INVALID_LEVEL" },
        output: badLogOut,
      }),
    ).toBe(1);
    expect(badLogOut.stdout).toEqual([]);
    expect(badLogOut.stderr.join("\n")).toContain("DEVTOOLS_LOG_LEVEL");

    const badFormatOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "browser", "status", "--json"], {
        env: { DEVTOOLS_LOG_FORMAT: "bogus" },
        isStderrTTY: true,
        output: badFormatOut,
      }),
    ).toBe(1);
    expect(badFormatOut.stdout).toEqual([]);
    expect(badFormatOut.stderr.join("\n")).toContain("DEVTOOLS_LOG_FORMAT");
    expect(badFormatOut.stderr.join("\n")).toContain("\x1b[31m");

    const badUpdateFormatOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "update", "--check"], {
        env: { NO_COLOR: "1", DEVTOOLS_LOG_FORMAT: "bogus" },
        output: badUpdateFormatOut,
      }),
    ).toBe(1);
    expect(badUpdateFormatOut.stdout).toEqual([]);
    expect(badUpdateFormatOut.stderr.join("\n")).toContain(
      "DEVTOOLS_LOG_FORMAT",
    );

    // Split-TTY error helpDoc follows stderr TTY independently of stdout TTY
    const splitStdoutTty = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "--unknown-flag"], {
        env: {},
        isStdoutTTY: true,
        isStderrTTY: false,
        output: splitStdoutTty,
      }),
    ).toBe(1);
    expect(splitStdoutTty.stdout).toEqual([]);
    // oxlint-disable-next-line no-control-regex -- assert ANSI absence on non-TTY stderr
    expect(/\x1b\[/.test(splitStdoutTty.stderr.join("\n"))).toBe(false);

    const splitStderrTty = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "--unknown-flag"], {
        env: {},
        isStdoutTTY: false,
        isStderrTTY: true,
        output: splitStderrTty,
      }),
    ).toBe(1);
    expect(splitStderrTty.stdout).toEqual([]);
    expect(splitStderrTty.stderr.join("\n")).toContain("\x1b[1mDESCRIPTION");
    expect(splitStderrTty.stderr.join("\n")).toContain("\x1b[1mUSAGE");
    expect(splitStderrTty.stderr.join("\n")).toContain("\x1b[1mFLAGS");

    // Error color suppression honors TERM=dumb, FORCE_COLOR=0, and NO_COLOR=1 overriding FORCE_COLOR=1
    for (const suppressedEnv of [
      { TERM: "dumb" },
      { FORCE_COLOR: "0" },
      { NO_COLOR: "1", FORCE_COLOR: "1" },
    ]) {
      const supOut = createBufferOutput();
      expect(
        await runCli(["bun", "devtools", "--unknown-flag"], {
          env: suppressedEnv,
          isStdoutTTY: true,
          isStderrTTY: true,
          output: supOut,
        }),
      ).toBe(1);
      expect(supOut.stdout).toEqual([]);
      // oxlint-disable-next-line no-control-regex -- assert ANSI absence on suppressed stderr
      expect(/\x1b\[/.test(supOut.stderr.join("\n"))).toBe(false);
    }

    // Omitted-output runCli path bypasses Bun console.error ANSI wrapping under NO_COLOR=1 + FORCE_COLOR=1
    const capturedRawErr: string[] = [];
    const rawErrSpy = spyOn(process.stderr, "write").mockImplementation(
      (
        chunk: string | Uint8Array,
        cbOrEnc?: BufferEncoding | ((err?: Error | null) => void),
        maybeCb?: (err?: Error | null) => void,
      ) => {
        capturedRawErr.push(String(chunk));
        const cb = typeof cbOrEnc === "function" ? cbOrEnc : maybeCb;
        if (typeof cb === "function") cb();
        return true;
      },
    );
    try {
      expect(
        await runCli(["bun", "devtools", "--unknown-flag"], {
          env: { NO_COLOR: "1", FORCE_COLOR: "1" },
          isStdoutTTY: true,
          isStderrTTY: true,
        }),
      ).toBe(1);
      // oxlint-disable-next-line no-control-regex -- assert Bun console.error did not wrap stderr
      expect(/\x1b\[/.test(capturedRawErr.join(""))).toBe(false);
      expect(capturedRawErr.join("")).toContain("Unrecognized flag");
    } finally {
      rawErrSpy.mockRestore();
    }

    // Invalid --port > 65535 and whitespace-only --static-dir
    const badPortOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "web", "--port", "99999"], {
        env: { NO_COLOR: "1" },
        output: badPortOut,
      }),
    ).toBe(1);
    expect(badPortOut.stderr.join("\n")).toContain(
      "Invalid value for flag --port",
    );

    const blankStaticOut = createBufferOutput();
    expect(
      await runCli(["bun", "devtools", "web", "--static-dir", "   "], {
        env: { NO_COLOR: "1" },
        output: blankStaticOut,
      }),
    ).toBe(1);
    expect(blankStaticOut.stderr.join("\n")).toContain(
      "Invalid value for flag --static-dir",
    );

    // Non-daemon SIGINT message formatting
    const sigSource = createMemorySignalSource();
    const sigOut = createBufferOutput();
    const listPromise = runCli(
      ["bun", "devtools", "lighthouse", "list", "--json"],
      {
        env: { NO_COLOR: "1", DEVTOOLS_DB_PATH: ":memory:" },
        signals: sigSource,
        output: sigOut,
      },
    );
    sigSource.emit("SIGINT");
    expect(await listPromise).toBe(130);

    // runWebCommand with omitted deps.output and non-Error prompt rejection
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("busy"),
    });
    try {
      const noOutOutcome = await runWebCommand(
        { port: blocker.port ?? 0, host: "127.0.0.1" },
        { isInteractive: () => false },
      );
      expect(noOutOutcome.exitCode).toBe(1);

      const nonObjErrOut = createBufferOutput();
      const nonObjErrOutcome = await runWebCommand(
        { port: blocker.port ?? 0, host: "127.0.0.1" },
        {
          isInteractive: () => true,
          output: nonObjErrOut,
          confirm: async () => {
            // oxlint-disable-next-line typescript/only-throw-error -- intentional null throw test
            throw null;
          },
        },
      );
      expect(nonObjErrOutcome.exitCode).toBe(1);
    } finally {
      await blocker.stop(true);
    }

    // executeCliMain fatal stderr fallback when deps.output is omitted
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation(
      (
        _chunk: string | Uint8Array,
        cbOrEnc?: BufferEncoding | ((err?: Error | null) => void),
        maybeCb?: (err?: Error | null) => void,
      ) => {
        const cb = typeof cbOrEnc === "function" ? cbOrEnc : maybeCb;
        if (typeof cb === "function") cb();
        return true;
      },
    );
    const exits: number[] = [];
    try {
      await executeCliMain(true, {
        argv: ["bun", "devtools", "--unknown-flag"],
        signals: createMemorySignalSource(),
        env: { NO_COLOR: "1" },
        exit: (c) => {
          exits.push(c);
        },
      });
      expect(exits).toEqual([1]);
    } finally {
      stderrSpy.mockRestore();
    }

    // browser install routed through runCli (aborted immediately so no network access)
    const installAc = new AbortController();
    installAc.abort(new Error("cancel install"));
    const installOut = createBufferOutput();
    expect(
      await runCli(
        [
          "bun",
          "devtools",
          "browser",
          "install",
          "--path",
          "/tmp/devtools-unused-install",
        ],
        {
          env: { NO_COLOR: "1" },
          signal: installAc.signal,
          output: installOut,
        },
      ),
    ).toBe(130);

    // runWebCommand interactive port conflict without confirm port
    const conflictBlocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("busy"),
    });
    try {
      const noConfirmOut = createBufferOutput();
      const noConfirmRes = await runWebCommand(
        { port: conflictBlocker.port ?? 0, host: "127.0.0.1" },
        { isInteractive: () => true, output: noConfirmOut },
      );
      expect(noConfirmRes.exitCode).toBe(1);
      expect(noConfirmOut.stderr.join("\n")).toContain("already in use");
    } finally {
      await conflictBlocker.stop(true);
    }

    // executeCliMain defaultExit fallback when deps.exit is omitted
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as never,
    );
    try {
      const defaultExitOut = createBufferOutput();
      await executeCliMain(true, {
        argv: ["bun", "devtools", "--unknown-flag"],
        signals: createMemorySignalSource(),
        output: defaultExitOut,
        env: { NO_COLOR: "1" },
      });
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      exitSpy.mockRestore();
    }

    // executeCliMain fatal .catch handler when runCli rejects
    const fatalOut = createBufferOutput();
    const fatalExits: number[] = [];
    const fatalSpy = spyOn(
      programModule,
      "runEffectCliTree",
    ).mockImplementation(() => {
      throw new Error("env-getter-boom");
    });
    try {
      const fatalCode = await executeCliMain(true, {
        argv: ["bun", "devtools", "--help"],
        signals: createMemorySignalSource(),
        output: fatalOut,
        env: { NO_COLOR: "1" },
        exit: (c) => {
          fatalExits.push(c);
        },
      });
      expect(fatalCode).toBe(1);
      expect(fatalExits).toEqual([1]);
      expect(fatalOut.stderr.join("\n")).toContain("env-getter-boom");
    } finally {
      fatalSpy.mockRestore();
    }

    // Daemon teardown failure logs to output.writeStderr and returns exit code 1
    const daemonMod = await import("../src/daemon");
    const stopSpy = spyOn(daemonMod, "startDaemon").mockResolvedValue({
      port: 4999,
      hostname: "127.0.0.1",
      staticDir: "/tmp/static",
      stop: async () => {
        throw new Error("stop-boom");
      },
    });
    try {
      const sig = createMemorySignalSource();
      const errOut = createBufferOutput();
      const webPromise = runCli(
        ["bun", "devtools", "web", "--port", "0", "--host", "127.0.0.1"],
        { env: { NO_COLOR: "1" }, signals: sig, output: errOut },
      );
      const deadline = Date.now() + 5000;
      while (
        Date.now() < deadline &&
        !errOut.stdout.join("\n").includes("DevTools daemon listening on")
      ) {
        await Bun.sleep(10);
      }
      sig.emit("SIGTERM");
      expect(await webPromise).toBe(1);
      expect(errOut.stderr.join("\n")).toContain(
        "Error during daemon shutdown: stop-boom",
      );

      // Same path with omitted output routes through Console.error and writes via raw process.stderr
      const sig2 = createMemorySignalSource();
      let resolveStarted2!: () => void;
      const started2 = new Promise<void>((resolve) => {
        resolveStarted2 = resolve;
      });
      stopSpy.mockImplementationOnce(async () => {
        resolveStarted2();
        return {
          port: 4999,
          hostname: "127.0.0.1",
          staticDir: "/tmp/static",
          stop: async () => {
            throw new Error("stop-boom");
          },
        };
      });
      const stdoutChunks2: string[] = [];
      const stderrChunks2: string[] = [];
      let resolveListening2!: () => void;
      const listening2 = new Promise<void>((resolve) => {
        resolveListening2 = resolve;
      });
      const stdoutSpy2 = spyOn(process.stdout, "write").mockImplementation(
        (
          chunk: string | Uint8Array,
          cbOrEnc?: BufferEncoding | ((err?: Error | null) => void),
          maybeCb?: (err?: Error | null) => void,
        ) => {
          const text = String(chunk);
          stdoutChunks2.push(text);
          if (text.includes("DevTools daemon listening on")) {
            resolveListening2();
          }
          const cb = typeof cbOrEnc === "function" ? cbOrEnc : maybeCb;
          if (typeof cb === "function") cb();
          return true;
        },
      );
      const stderrSpy2 = spyOn(process.stderr, "write").mockImplementation(
        (
          chunk: string | Uint8Array,
          cbOrEnc?: BufferEncoding | ((err?: Error | null) => void),
          maybeCb?: (err?: Error | null) => void,
        ) => {
          stderrChunks2.push(String(chunk));
          const cb = typeof cbOrEnc === "function" ? cbOrEnc : maybeCb;
          if (typeof cb === "function") cb();
          return true;
        },
      );
      try {
        const webPromise2 = runCli(
          ["bun", "devtools", "web", "--port", "0", "--host", "127.0.0.1"],
          { env: { NO_COLOR: "1" }, signals: sig2 },
        );
        await started2;
        await listening2;
        sig2.emit("SIGTERM");
        expect(await webPromise2).toBe(1);
        expect(stderrChunks2.join("")).toContain(
          "Error during daemon shutdown: stop-boom",
        );
        expect(stdoutChunks2.join("")).toContain(
          "DevTools daemon listening on",
        );
      } finally {
        stdoutSpy2.mockRestore();
        stderrSpy2.mockRestore();
      }

      // Direct runCliEffect with TestConsole.layer captures daemon shutdown error with zero process.stderr leakage
      const sig3 = createMemorySignalSource();
      let resolveStarted3!: () => void;
      const started3 = new Promise<void>((resolve) => {
        resolveStarted3 = resolve;
      });
      stopSpy.mockImplementationOnce(async () => {
        resolveStarted3();
        return {
          port: 4997,
          hostname: "127.0.0.1",
          staticDir: "/tmp/static",
          stop: async () => {
            throw new Error("stop-boom");
          },
        };
      });
      const tcResult = await Effect.runPromise(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            runCliEffect(["web", "--port", "0", "--host", "127.0.0.1"], {
              env: { NO_COLOR: "1" },
              signals: sig3,
            }),
          );
          yield* Effect.promise(() => started3);
          sig3.emit("SIGTERM");
          const code = yield* Fiber.join(fiber);
          const logs = yield* TestConsole.logLines;
          const errs = yield* TestConsole.errorLines;
          return { code, logs, errs };
        }).pipe(
          Effect.provide(Layer.mergeAll(BunServices.layer, TestConsole.layer)),
        ),
      );
      expect(tcResult.code).toBe(1);
      expect(tcResult.logs.map(String).join("\n")).toContain(
        "DevTools daemon listening on",
      );
      expect(tcResult.errs.map(String).join("\n")).toContain(
        "Error during daemon shutdown: stop-boom",
      );

      // Already-aborted signal during daemon wait hits waitForAbort early return
      const preAbortedAc = new AbortController();
      stopSpy.mockImplementationOnce(async () => {
        preAbortedAc.abort(new Error("abort-during-start"));
        return {
          port: 4998,
          hostname: "127.0.0.1",
          staticDir: "/tmp/static",
          stop: async () => {},
        };
      });
      expect(
        await runCli(
          ["bun", "devtools", "web", "--port", "0", "--host", "127.0.0.1"],
          {
            env: { NO_COLOR: "1" },
            signal: preAbortedAc.signal,
            output: createBufferOutput(),
          },
        ),
      ).toBe(0);

      // Interrupting runCliEffect fiber aborts work, stops daemon, and detaches signal listeners
      const interruptSignals = createMemorySignalSource();
      let stopCalls = 0;
      let resolveInterruptListening!: () => void;
      const interruptListening = new Promise<void>((resolve) => {
        resolveInterruptListening = resolve;
      });
      const interruptOut = {
        writeStdout: (line: string) => {
          if (line.includes("DevTools daemon listening on")) {
            resolveInterruptListening();
          }
        },
        writeStderr: () => {},
      };
      stopSpy.mockImplementationOnce(async () => ({
        port: 4996,
        hostname: "127.0.0.1",
        staticDir: "/tmp/static",
        stop: async () => {
          stopCalls += 1;
        },
      }));
      const interruptFiber = Effect.runFork(
        runCliEffect(["web", "--port", "0", "--host", "127.0.0.1"], {
          env: { NO_COLOR: "1" },
          signals: interruptSignals,
          output: interruptOut,
        }).pipe(Effect.provide(BunServices.layer)),
      );
      await interruptListening;
      // Wait one event-loop turn so runCliEffect enters waitForAbort after runEffectCliTree returns
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      expect(interruptSignals.listenerCount("SIGINT")).toBe(1);
      expect(interruptSignals.listenerCount("SIGTERM")).toBe(1);
      await Effect.runPromise(Fiber.interrupt(interruptFiber));
      expect(stopCalls).toBe(1);
      expect(interruptSignals.listenerCount("SIGINT")).toBe(0);
      expect(interruptSignals.listenerCount("SIGTERM")).toBe(0);
    } finally {
      stopSpy.mockRestore();
    }

    // executeCliMain fatal stderr fallback when output is omitted and runCli rejects
    const fatalNoOutSpy = spyOn(
      programModule,
      "runEffectCliTree",
    ).mockImplementation(() => {
      throw new Error("fatal-no-output");
    });
    const stderrNoOutSpy = spyOn(process.stderr, "write").mockImplementation(
      (
        _chunk: string | Uint8Array,
        cbOrEnc?: BufferEncoding | ((err?: Error | null) => void),
        maybeCb?: (err?: Error | null) => void,
      ) => {
        const cb = typeof cbOrEnc === "function" ? cbOrEnc : maybeCb;
        if (typeof cb === "function") cb();
        return true;
      },
    );
    const fatalNoOutExits: number[] = [];
    try {
      await executeCliMain(true, {
        argv: ["bun", "devtools", "--help"],
        signals: createMemorySignalSource(),
        env: { NO_COLOR: "1" },
        exit: (c) => {
          fatalNoOutExits.push(c);
        },
      });
      expect(fatalNoOutExits).toEqual([1]);
      expect(stderrNoOutSpy).toHaveBeenCalled();
    } finally {
      stderrNoOutSpy.mockRestore();
      fatalNoOutSpy.mockRestore();
    }

    // Interrupt-only exit without host signal maps to 130
    const interruptOnlySpy = spyOn(
      programModule,
      "runEffectCliTree",
    ).mockReturnValue(Effect.interrupt);
    try {
      expect(
        await runCli(["bun", "devtools", "--help"], {
          env: { NO_COLOR: "1" },
          output: createBufferOutput(),
        }),
      ).toBe(130);
    } finally {
      interruptOnlySpy.mockRestore();
    }
  });

  test("runCli reports unexpected rejected handler promise to stderr without double-printing handled errors", async () => {
    const out = createBufferOutput();
    const code = await runCli(["bun", "devtools", "update", "--check"], {
      env: { NO_COLOR: "1" },
      output: out,
      checkLiveDaemon: async () => {
        throw new Error("daemon-inspection-failed");
      },
    });
    expect(code).toBe(1);
    const stderr = out.stderr.join("\n");
    expect(stderr).toContain("daemon-inspection-failed");
    // oxlint-disable-next-line no-control-regex -- assert ANSI escape absence under NO_COLOR=1
    expect(/\x1b\[/.test(stderr)).toBe(false);

    // Non-Error rejection is stringified and reported
    const nonErrOut = createBufferOutput();
    const nonErrCode = await runCli(["bun", "devtools", "update", "--check"], {
      env: { NO_COLOR: "1" },
      output: nonErrOut,
      checkLiveDaemon: async () => {
        // oxlint-disable-next-line typescript/only-throw-error -- intentional non-Error rejection test
        throw "raw-inspection-failure";
      },
    });
    expect(nonErrCode).toBe(1);
    expect(nonErrOut.stderr.join("\n")).toContain("raw-inspection-failure");

    // Handled CliPreflightError is printed exactly once (not duplicated by main.ts)
    const preflightOut = createBufferOutput();
    const preflightCode = await runCli(
      ["bun", "devtools", "update", "--check"],
      {
        env: { NO_COLOR: "1", DEVTOOLS_LOG_FORMAT: "invalid-format" },
        output: preflightOut,
      },
    );
    expect(preflightCode).toBe(1);
    const preflightMatches = preflightOut.stderr
      .join("\n")
      .match(/invalid-format/g);
    expect(preflightMatches?.length).toBe(1);
  });

  test("runCli awaits pending raw stdout write callbacks before resolving", async () => {
    let writeCompleted = false;
    let releaseWrite!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let resolvePendingCallback!: () => void;
    const stdoutSpy = spyOn(process.stdout, "write").mockImplementation(
      (
        _chunk: string | Uint8Array,
        cbOrEnc?: BufferEncoding | ((err?: Error | null) => void),
        maybeCb?: (err?: Error | null) => void,
      ) => {
        const cb = typeof cbOrEnc === "function" ? cbOrEnc : maybeCb;
        releaseWrite();
        if (typeof cb === "function") {
          resolvePendingCallback = () => {
            writeCompleted = true;
            cb();
          };
        }
        return true;
      },
    );
    try {
      let resolved = false;
      const cliPromise = runCli(["bun", "devtools", "--version"], {
        env: { NO_COLOR: "1" },
      }).then((code) => {
        resolved = true;
        return code;
      });
      await writeStarted;
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      expect(resolved).toBe(false);
      expect(writeCompleted).toBe(false);
      resolvePendingCallback();
      expect(await cliPromise).toBe(0);
      expect(writeCompleted).toBe(true);
    } finally {
      stdoutSpy.mockRestore();
    }
  });

  test("runCliEffect forwards AbortSignal into Prompt.Confirm so abort cancels pending prompt and cleans up", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("busy"),
    });
    const occupiedPort = blocker.port ?? 0;

    try {
      let promptOpened!: () => void;
      const promptOpenedPromise = new Promise<void>((resolve) => {
        promptOpened = resolve;
      });
      let promptCleanedUp = false;
      const pendingTerminal = Terminal.make({
        columns: Effect.succeed(80),
        rows: Effect.succeed(24),
        size: Effect.die("unused"),
        readInput: Effect.acquireRelease(
          Effect.gen(function* () {
            const queue = yield* Queue.unbounded<
              Terminal.UserInput,
              Cause.Done
            >();
            promptOpened();
            return queue;
          }),
          () =>
            Effect.sync(() => {
              promptCleanedUp = true;
            }),
        ),
        readLine: Effect.never,
        display: () => Effect.void,
      });

      const controller = new AbortController();
      const layer = Layer.mergeAll(
        BunServices.layer,
        Stdio.layerTest({}),
        TestConsole.layer,
        Layer.succeed(Terminal.Terminal, pendingTerminal),
      );
      const out = createBufferOutput();
      const runPromise = Effect.runPromise(
        runCliEffect(
          ["web", "--port", String(occupiedPort), "--host", "127.0.0.1"],
          {
            env: { NO_COLOR: "1" },
            signal: controller.signal,
            output: out,
            isStdinTTY: true,
            isStdoutTTY: true,
            isStderrTTY: true,
          },
        ).pipe(Effect.provide(layer)),
      );

      await promptOpenedPromise;
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      controller.abort(new Error("cancel-prompt"));
      const code = await runPromise;
      expect(code).toBe(130);
      expect(promptCleanedUp).toBe(true);
    } finally {
      await blocker.stop(true);
    }
  });
});
