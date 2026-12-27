import { describe, expect, spyOn, test } from "bun:test";
import { RuntimeConfigError } from "@devtools/core";
import {
  createBufferOutput,
  createMemorySignalSource,
  createTeardown,
} from "@devtools/core/node";
import {
  bindManagedServer,
  resolveServerConfig,
  runServerCli,
  type ServerInstance,
} from "../src/app/server";
import { executeServerMain } from "../src/app/server-cli";

describe("Server Configuration Resolution", () => {
  test("returns defaults when options and env are empty", () => {
    const config = resolveServerConfig({ env: {} });
    expect(config.port).toBe(4000);
    expect(config.host).toBe("127.0.0.1");
  });

  test("returns defaults when called with no arguments", () => {
    const config = resolveServerConfig();
    expect(typeof config.port).toBe("number");
    expect(typeof config.host).toBe("string");
  });

  test("prefers options over env", () => {
    const config = resolveServerConfig({
      port: 5000,
      host: "0.0.0.0",
      env: { PORT: "3000", HOST: "10.0.0.1" },
    });
    expect(config.port).toBe(5000);
    expect(config.host).toBe("0.0.0.0");
  });

  test("supports hostname option alias for Bun.serve compatibility", () => {
    const config = resolveServerConfig({
      hostname: "0.0.0.0",
      env: {},
    });
    expect(config.host).toBe("0.0.0.0");
    expect(config.port).toBe(4000);
  });

  test("uses env when options are not provided", () => {
    const config = resolveServerConfig({
      env: { PORT: "4500", HOST: "192.168.1.50" },
    });
    expect(config.port).toBe(4500);
    expect(config.host).toBe("192.168.1.50");
  });

  test("rejects invalid PORT and HOST inputs with actionable RuntimeConfigError diagnostics", () => {
    for (const badPort of ["4000abc", "4000.5", "NaN", "", "   "]) {
      expect(() => resolveServerConfig({ env: { PORT: badPort } })).toThrow(
        RuntimeConfigError,
      );
      expect(() => resolveServerConfig({ env: { PORT: badPort } })).toThrow(
        `Invalid environment variable PORT="${badPort}": must be an integer between 0 and 65535`,
      );
    }

    expect(() => resolveServerConfig({ port: 70000, env: {} })).toThrow(
      'Invalid port number "70000": must be an integer between 0 and 65535',
    );
    expect(() => resolveServerConfig({ env: { HOST: "" } })).toThrow(
      'Invalid environment variable HOST="": must be a non-empty hostname or IP address',
    );
    expect(() => resolveServerConfig({ host: "", env: {} })).toThrow(
      'Invalid host "": must be a non-empty hostname or IP address',
    );
  });

  test("trims whitespace from PORT env var", () => {
    const cfg = resolveServerConfig({
      env: { PORT: "  4321  " },
    });
    expect(cfg.port).toBe(4321);
  });

  test("resolveServerConfig respects injected env seam", () => {
    const cfg = resolveServerConfig({
      env: { HOST: "0.0.0.0", PORT: "4321" },
    });
    expect(cfg).toEqual({ host: "0.0.0.0", port: 4321 });
  });

  test("supports ephemeral port 0", () => {
    const cfg = resolveServerConfig({ port: 0, env: {} });
    expect(cfg.port).toBe(0);
    expect(cfg.host).toBe("127.0.0.1");
  });
});

describe("runServerCli", () => {
  test("starts server, logs listening announcement, and triggers shutdown on signal", async () => {
    let stopped = false;
    let exitCode: number | undefined;
    const signals = createMemorySignalSource();
    const output = createBufferOutput();

    const instance = await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4000 }),
      start: () => ({
        server: {
          hostname: "127.0.0.1",
        } as unknown as ServerInstance["server"],
        port: 4000,
        stop: () => {
          stopped = true;
        },
      }),
      output,
      signals,
      exit: (code) => {
        exitCode = code;
      },
    });

    expect(instance).toBeDefined();
    expect(output.stdout).toContain(
      "Server listening on http://127.0.0.1:4000",
    );

    expect(signals.listenerCount("SIGINT")).toBe(1);
    expect(signals.listenerCount("SIGTERM")).toBe(1);

    signals.emit("SIGTERM");
    await Bun.sleep(5);
    expect(stopped).toBe(true);
    expect(exitCode).toBe(0);
    expect(output.stdout).toContain("Shutting down server...");
    expect(output.stderr).toEqual([]);
  });

  test("catches RuntimeConfigError and issue-shaped config errors, logs single-line diagnostic, and exits 1", async () => {
    let exitCode: number | undefined;
    const output = createBufferOutput();

    const res = await runServerCli({
      resolveConfig: () => {
        return resolveServerConfig({ env: { PORT: "99999" } });
      },
      output,
      exit: (code) => {
        exitCode = code;
      },
    });

    expect(res).toBeUndefined();
    expect(exitCode).toBe(1);
    expect(output.stderr[0]).toBe(
      'Invalid server configuration: Invalid environment variable PORT="99999": must be an integer between 0 and 65535',
    );

    const hostOutput = createBufferOutput();
    let hostExitCode: number | undefined;
    await runServerCli({
      resolveConfig: () => resolveServerConfig({ env: { HOST: "" } }),
      output: hostOutput,
      exit: (code) => {
        hostExitCode = code;
      },
    });
    expect(hostExitCode).toBe(1);
    expect(hostOutput.stderr[0]).toBe(
      'Invalid server configuration: Invalid environment variable HOST="": must be a non-empty hostname or IP address',
    );

    const issuesOutput = createBufferOutput();
    let issuesExitCode: number | undefined;
    await runServerCli({
      resolveConfig: () => {
        // oxlint-disable-next-line typescript/only-throw-error -- intentional non-Error schema throw test
        throw { issues: [{ message: "custom schema failure" }] };
      },
      output: issuesOutput,
      exit: (code) => {
        issuesExitCode = code;
      },
    });
    expect(issuesExitCode).toBe(1);
    expect(issuesOutput.stderr[0]).toBe(
      "Invalid server configuration: custom schema failure",
    );
  });

  test("catches EADDRINUSE conflict by code or message, logs actionable message with port, and exits 1", async () => {
    let exitCode: number | undefined;
    const output = createBufferOutput();

    const res = await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4000 }),
      start: () => {
        throw Object.assign(new Error("bind failure"), { code: "EADDRINUSE" });
      },
      output,
      exit: (code) => {
        exitCode = code;
      },
    });

    expect(res).toBeUndefined();
    expect(exitCode).toBe(1);
    expect(output.stderr[0]).toContain(
      "Port 4000 is already in use. Set PORT=<port> to use an alternate port.",
    );

    const msgOutput = createBufferOutput();
    let msgExitCode: number | undefined;
    const msgRes = await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4001 }),
      start: () => {
        throw new Error("socket address already in use");
      },
      output: msgOutput,
      exit: (code) => {
        msgExitCode = code;
      },
    });
    expect(msgRes).toBeUndefined();
    expect(msgExitCode).toBe(1);
    expect(msgOutput.stderr[0]).toContain(
      "Port 4001 is already in use. Set PORT=<port> to use an alternate port.",
    );
  });

  test("catches generic unexpected error, logs failure, and exits 1", async () => {
    let exitCode: number | undefined;
    const output = createBufferOutput();

    const res = await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4000 }),
      start: () => {
        throw new Error("unexpected disk failure");
      },
      output,
      exit: (code) => {
        exitCode = code;
      },
    });

    expect(res).toBeUndefined();
    expect(exitCode).toBe(1);
    expect(output.stderr[0]).toContain("Failed to start server:");
    expect(output.stderr[0]).toContain("unexpected disk failure");

    const rawRes = await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4000 }),
      start: () => {
        // oxlint-disable-next-line typescript/only-throw-error -- intentional non-Error throw test
        throw "raw-startup-string";
      },
      output,
      exit: (code) => {
        exitCode = code;
      },
    });
    expect(rawRes).toBeUndefined();
    expect(output.stderr[1]).toContain("raw-startup-string");
  });

  test("awaits teardown before calling exit(1) when a post-start step throws", async () => {
    const events: string[] = [];
    const output = createBufferOutput();
    output.writeStdout = () => {
      throw new Error("stdout failed after bind");
    };

    const res = await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4000 }),
      start: () => ({
        server: {
          hostname: "127.0.0.1",
        } as unknown as ServerInstance["server"],
        port: 4000,
        stop: async () => {
          await Bun.sleep(5);
          events.push("stop");
        },
      }),
      output,
      exit: (code) => {
        events.push(`exit:${code}`);
      },
    });

    expect(res).toBeUndefined();
    expect(events).toEqual(["stop", "exit:1"]);
    expect(output.stderr[0]).toContain("stdout failed after bind");
  });

  test("binds to process signal source by default and detaches on stop()", async () => {
    const beforeSigint = process.listenerCount("SIGINT");
    const beforeSigterm = process.listenerCount("SIGTERM");
    const output = createBufferOutput();
    let stopped = false;

    const instance = await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 0 }),
      start: () => ({
        server: {
          hostname: "127.0.0.1",
        } as unknown as ServerInstance["server"],
        port: 0,
        stop: () => {
          stopped = true;
        },
      }),
      output,
      exit: () => {},
    });

    expect(instance).toBeDefined();
    expect(process.listenerCount("SIGINT")).toBe(beforeSigint + 1);
    expect(process.listenerCount("SIGTERM")).toBe(beforeSigterm + 1);

    await instance?.stop();
    expect(stopped).toBe(true);
    expect(process.listenerCount("SIGINT")).toBe(beforeSigint);
    expect(process.listenerCount("SIGTERM")).toBe(beforeSigterm);
  });

  test("awaits async instance.stop() before exiting and force-exits on second signal", async () => {
    let stopCalls = 0;
    let releaseStop!: () => void;
    const stopGate = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });
    const exitCodes: number[] = [];
    const signals = createMemorySignalSource();
    const output = createBufferOutput();

    await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4000 }),
      start: () => ({
        server: {
          hostname: "127.0.0.1",
        } as unknown as ServerInstance["server"],
        port: 4000,
        stop: async () => {
          stopCalls += 1;
          await stopGate;
        },
      }),
      output,
      signals,
      exit: (code) => {
        exitCodes.push(code);
      },
    });

    signals.emit("SIGINT");
    await Bun.sleep(5);
    expect(stopCalls).toBe(1);
    expect(exitCodes).toEqual([]);

    signals.emit("SIGTERM");
    expect(stopCalls).toBe(1);
    expect(exitCodes).toEqual([143]);

    releaseStop();
    await Bun.sleep(10);
    expect(exitCodes).toEqual([143, 0]);
  });

  test("logs shutdown error and exits 1 when async instance.stop() rejects", async () => {
    const shutdownErr = new Error("stop rejected");
    const exitCodes: number[] = [];
    const signals = createMemorySignalSource();
    const output = createBufferOutput();

    await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4000 }),
      start: () => ({
        server: {
          hostname: "127.0.0.1",
        } as unknown as ServerInstance["server"],
        port: 4000,
        stop: async () => {
          throw shutdownErr;
        },
      }),
      output,
      signals,
      exit: (code) => {
        exitCodes.push(code);
      },
    });

    signals.emit("SIGTERM");
    await Bun.sleep(10);
    expect(exitCodes).toEqual([1]);
    expect(output.stderr[0]).toContain(
      "Failed to shut down server cleanly: stop rejected",
    );
  });

  test("logs shutdown error and exits 1 when synchronous instance.stop() throws non-Error", async () => {
    const exitCodes: number[] = [];
    const signals = createMemorySignalSource();
    const output = createBufferOutput();

    await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4000 }),
      start: () => ({
        server: {
          hostname: "127.0.0.1",
        } as unknown as ServerInstance["server"],
        port: 4000,
        stop: () => {
          // oxlint-disable-next-line typescript/only-throw-error -- intentional non-Error throw test
          throw "sync stop failure";
        },
      }),
      output,
      signals,
      exit: (code) => {
        exitCodes.push(code);
      },
    });

    signals.emit("SIGINT");
    await Bun.sleep(10);
    expect(exitCodes).toEqual([1]);
    expect(output.stderr[0]).toContain(
      "Failed to shut down server cleanly: sync stop failure",
    );
  });

  test("executeServerMain only runs CLI when isMain is true", async () => {
    expect(executeServerMain(false)).toBeUndefined();

    const exitCodes: number[] = [];
    const output = createBufferOutput();
    const signals = createMemorySignalSource();
    const res = await executeServerMain(true, {
      resolveConfig: () => ({ host: "127.0.0.1", port: 4123 }),
      start: () => ({
        server: {
          hostname: "127.0.0.1",
        } as unknown as ServerInstance["server"],
        port: 4123,
        stop: async () => {},
      }),
      output,
      signals,
      exit: (code) => {
        exitCodes.push(code);
      },
    });
    expect(res?.port).toBe(4123);
    expect(output.stdout[0]).toContain("http://127.0.0.1:4123");
    void res?.stop();
    expect(exitCodes).toEqual([]);
  });

  test("executeServerMain falls back to process.exit(1) when deps.exit is omitted", async () => {
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as never,
    );
    const output = createBufferOutput();
    try {
      const res = await executeServerMain(true, {
        resolveConfig: () => ({ host: "127.0.0.1", port: 4123 }),
        start: () => {
          throw new Error("startup boom");
        },
        output,
      });
      expect(res).toBeUndefined();
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(output.stderr[0]).toContain("startup boom");
    } finally {
      exitSpy.mockRestore();
    }
  });

  test("executeServerMain falls back to process.exit(1) when deps is omitted", async () => {
    const origPort = process.env.PORT;
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => undefined) as never,
    );
    const consoleErrSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      process.env.PORT = "invalid";
      const res = await executeServerMain(true);
      expect(res).toBeUndefined();
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      if (origPort === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = origPort;
      }
      consoleErrSpy.mockRestore();
      exitSpy.mockRestore();
    }
  });

  test("isolates independent runServerCli scopes, forwards teardown signal to start(), and prints banner only on OS signals", async () => {
    const output1 = createBufferOutput();
    const output2 = createBufferOutput();
    const signals1 = createMemorySignalSource();
    const signals2 = createMemorySignalSource();
    const exitCodes1: number[] = [];
    const exitCodes2: number[] = [];
    let stopCount1 = 0;
    let stopCount2 = 0;
    let capturedSignal1: AbortSignal | undefined;
    let capturedSignal2: AbortSignal | undefined;

    const cli1 = await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4201 }),
      start: (opts) => {
        capturedSignal1 = opts?.signal;
        return {
          server: {
            hostname: "127.0.0.1",
          } as unknown as ServerInstance["server"],
          port: 4201,
          stop: async () => {
            stopCount1 += 1;
          },
        };
      },
      output: output1,
      signals: signals1,
      exit: (code) => exitCodes1.push(code),
    });

    const cli2 = await runServerCli({
      resolveConfig: () => ({ host: "127.0.0.1", port: 4202 }),
      start: (opts) => {
        capturedSignal2 = opts?.signal;
        return {
          server: {
            hostname: "127.0.0.1",
          } as unknown as ServerInstance["server"],
          port: 4202,
          stop: async () => {
            stopCount2 += 1;
          },
        };
      },
      output: output2,
      signals: signals2,
      exit: (code) => exitCodes2.push(code),
    });

    expect(cli1).toBeDefined();
    expect(cli2).toBeDefined();
    expect(capturedSignal1?.aborted).toBe(false);
    expect(capturedSignal2?.aborted).toBe(false);

    // Manual stop detaches listeners cleanly and skips signal banner
    await cli2?.stop();
    expect(capturedSignal2?.aborted).toBe(true);
    expect(capturedSignal1?.aborted).toBe(false);
    expect(stopCount1).toBe(0);
    expect(stopCount2).toBe(1);
    expect(output2.stdout).not.toContain("Shutting down server...");
    expect(signals2.listenerCount("SIGTERM")).toBe(0);

    // OS signal stops only instance 1, emits shutdown banner once, and exits 0
    signals1.emit("SIGTERM");
    await new Promise((r) => setTimeout(r, 15));

    expect(capturedSignal1?.aborted).toBe(true);
    expect(stopCount1).toBe(1);
    expect(stopCount2).toBe(1);
    expect(output1.stdout).toContain("Shutting down server...");
    expect(exitCodes1).toEqual([0]);
    expect(exitCodes2).toEqual([]);
  });
});

describe("bindManagedServer", () => {
  test("swallows secondary teardown rejections when Bun.serve bind fails", async () => {
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response("busy");
      },
    });
    const occupiedPort = blocker.port ?? 0;
    const teardown = createTeardown();
    teardown.defer(async () => {
      throw new Error("secondary cleanup failure");
    });

    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      expect(() =>
        bindManagedServer({
          port: occupiedPort,
          hostname: "127.0.0.1",
          teardown,
          fetch: () => new Response("ok"),
        }),
      ).toThrow();

      await Bun.sleep(10);
      expect(teardown.isShuttingDown).toBe(true);
      expect(unhandledRejections).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      await blocker.stop(true);
    }
  });
});
