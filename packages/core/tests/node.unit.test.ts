import { describe, expect, it, spyOn } from "bun:test";
import { dirname, join, resolve } from "node:path";

import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as TestConsole from "effect/testing/TestConsole";

import { RuntimeConfigError } from "../src/config";
import {
  TRACER_SPAN_NAMESPACES,
  attachHostSignals,
  createBufferOutput,
  createConsoleOutput,
  createEnvConfigProvider,
  createMemorySignalSource,
  createObservabilityLayer,
  createObservabilityLayerFromEnv,
  findWorkspaceRootEffect,
  formatSpanName,
  getHostHomeDir,
  getHostNetworkInterfaces,
  getHostPlatform,
  getHostTempDir,
  isStandaloneRuntime,
  loadRuntimeConfig,
  normalizeOptionalEnvString,
  readOptionalEnvStrings,
  resolveObservabilityConfig,
} from "../src/node";

describe("@devtools/core/node workspace utilities", () => {
  it("isStandaloneRuntime honors explicit override and falls back to Bun.isStandaloneExecutable", () => {
    expect(isStandaloneRuntime(true)).toBe(true);
    expect(isStandaloneRuntime(false)).toBe(false);
    expect(isStandaloneRuntime()).toBe(Bun.isStandaloneExecutable);
  });

  it("host-env helpers return live OS home, temp, platform, and network interface values", () => {
    expect(getHostHomeDir().length).toBeGreaterThan(0);
    expect(getHostTempDir().length).toBeGreaterThan(0);
    expect(getHostPlatform()).toBe(process.platform);
    expect(typeof getHostNetworkInterfaces()).toBe("object");
  });
});

describe("Host Process Boundary Signal & Output Ports", () => {
  it("handles 1st signal gracefully, forces exit on 2nd signal, and detaches listeners cleanly", async () => {
    const signals = createMemorySignalSource();
    const output = createBufferOutput();
    const exitCodes: number[] = [];
    let shuttingDown = false;

    let releaseWork!: () => void;
    const workGate = new Promise<void>((res) => {
      releaseWork = res;
    });

    const handle = attachHostSignals({
      onShutdown: async () => {
        shuttingDown = true;
        await workGate;
      },
      signals,
      output,
      exit: (code) => {
        exitCodes.push(code);
      },
      exitCodeOnSignal: 0,
      formatFirstSignalMessage: (sig) => `Graceful ${sig}`,
    });

    expect(signals.listenerCount("SIGINT")).toBe(1);
    expect(signals.listenerCount("SIGTERM")).toBe(1);

    // 1st SIGINT starts graceful shutdown
    signals.emit("SIGINT");
    output.writeStdout("shutdown-started");
    expect(output.stdout).toEqual(["shutdown-started"]);
    expect(output.stderr).toEqual(["Graceful SIGINT"]);
    expect(shuttingDown).toBe(true);
    expect(exitCodes).toEqual([]);

    // 2nd SIGINT forces immediate exit 130
    signals.emit("SIGINT");
    expect(exitCodes).toEqual([130]);

    // 2nd SIGTERM forces immediate exit 143 while shutdown still pending
    signals.emit("SIGTERM");
    expect(exitCodes).toEqual([130, 143]);

    // Completing graceful shutdown detaches listeners and calls exitCodeOnSignal (0)
    releaseWork();
    await Bun.sleep(10);
    expect(exitCodes).toEqual([130, 143, 0]);
    expect(signals.listenerCount("SIGINT")).toBe(0);
    expect(signals.listenerCount("SIGTERM")).toBe(0);

    // Detach is idempotent
    handle.detach();
  });

  it("supports suppressed second-signal force exit, null message suppression, and shutdown error exit 1", async () => {
    const signals = createMemorySignalSource();
    const output = createBufferOutput();
    const exitCodes: number[] = [];

    let releaseWork!: () => void;
    const workGate = new Promise<void>((res) => {
      releaseWork = res;
    });

    attachHostSignals({
      onShutdown: async () => {
        await workGate;
        throw new Error("cleanup boom");
      },
      signals,
      output,
      exit: (code) => {
        exitCodes.push(code);
      },
      forceExitOnSecondSignal: false,
      formatFirstSignalMessage: () => null,
      formatErrorMessage: (err) => `Custom err: ${(err as Error).message}`,
    });

    signals.emit("SIGTERM");
    signals.emit("SIGTERM");
    expect(output.stderr).toEqual([]);
    expect(exitCodes).toEqual([]);

    releaseWork();
    await Bun.sleep(10);
    expect(output.stderr).toEqual(["Custom err: cleanup boom"]);
    expect(exitCodes).toEqual([1]);
    expect(signals.listenerCount("SIGTERM")).toBe(0);
  });

  it("uses default signal exit codes, default messages, and exercises default process/console seams", async () => {
    const signals = createMemorySignalSource();
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (() => {}) as never,
    );

    try {
      const consoleOut = createConsoleOutput();
      consoleOut.writeStdout("stdout line");
      consoleOut.writeStderr("stderr line");
      expect(logSpy).toHaveBeenCalledWith("stdout line");
      expect(errSpy).toHaveBeenCalledWith("stderr line");

      // Default message + default exitCodeOnSignal (SIGTERM -> 143) + default output/exit
      attachHostSignals({
        onShutdown: () => {},
        signals,
      });
      signals.emit("SIGTERM");
      await Bun.sleep(10);
      expect(errSpy).toHaveBeenCalledWith("Received SIGTERM. Shutting down...");
      expect(exitSpy).toHaveBeenCalledWith(143);

      // Default error formatting with Error instance & function exitCodeOnSignal
      const fnExitCodes: number[] = [];
      const errSignals = createMemorySignalSource();
      attachHostSignals({
        onShutdown: () => Promise.reject(new Error("boom")),
        signals: errSignals,
        exitCodeOnSignal: (sig) => (sig === "SIGTERM" ? 2 : 3),
      });
      errSignals.emit("SIGINT");
      await Bun.sleep(10);
      expect(errSpy).toHaveBeenCalledWith("Failed to shut down cleanly: boom");
      expect(exitSpy).toHaveBeenCalledWith(1);

      const fnSignals = createMemorySignalSource();
      attachHostSignals({
        onShutdown: () => {},
        signals: fnSignals,
        exit: (code) => {
          fnExitCodes.push(code);
        },
        exitCodeOnSignal: (sig) => (sig === "SIGTERM" ? 2 : 3),
      });
      fnSignals.emit("SIGTERM");
      await Bun.sleep(10);
      expect(fnExitCodes).toEqual([2]);

      // Default error formatting with non-Error rejection
      const sigintSignals = createMemorySignalSource();
      attachHostSignals({
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- intentionally tests non-Error rejection formatting
        onShutdown: () => Promise.reject("raw failure"),
        signals: sigintSignals,
      });
      sigintSignals.emit("SIGINT");
      await Bun.sleep(10);
      expect(errSpy).toHaveBeenCalledWith(
        "Failed to shut down cleanly: raw failure",
      );
      expect(exitSpy).toHaveBeenCalledWith(1);

      // Default process signal source attaches and detaches without leaking listeners
      const beforeInt = process.listenerCount("SIGINT");
      const beforeTerm = process.listenerCount("SIGTERM");
      const procHandle = attachHostSignals({
        onShutdown: () => {},
      });
      expect(process.listenerCount("SIGINT")).toBe(beforeInt + 1);
      expect(process.listenerCount("SIGTERM")).toBe(beforeTerm + 1);
      procHandle.detach();
      expect(process.listenerCount("SIGINT")).toBe(beforeInt);
      expect(process.listenerCount("SIGTERM")).toBe(beforeTerm);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      exitSpy.mockRestore();
    }
  });
});

function makeMemoryFsLayer(
  files: ReadonlyMap<string, string | Error>,
  directories: ReadonlySet<string>,
): Layer.Layer<FileSystem.FileSystem | Path.Path> {
  const fsLayer = Layer.succeed(
    FileSystem.FileSystem,
    FileSystem.makeNoop({
      exists: (targetPath) => {
        const entry = files.get(targetPath);
        if (entry instanceof Error) {
          return Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "exists",
              pathOrDescriptor: targetPath,
              cause: entry,
            }),
          );
        }
        return Effect.succeed(
          entry !== undefined || directories.has(targetPath),
        );
      },
      readFileString: (targetPath) => {
        const entry = files.get(targetPath);
        if (entry instanceof Error) {
          return Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "readFileString",
              pathOrDescriptor: targetPath,
              cause: entry,
            }),
          );
        }
        if (entry === undefined) {
          return Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "FileSystem",
              method: "readFileString",
              pathOrDescriptor: targetPath,
            }),
          );
        }
        return Effect.succeed(entry);
      },
    }),
  );

  const pathLayer = Layer.succeed(
    Path.Path,
    Path.Path.of({
      [Path.TypeId]: Path.TypeId,
      sep: "/",
      basename: (p) => p,
      dirname: (p) => dirname(p),
      extname: () => "",
      format: () => "",
      fromFileUrl: () => Effect.die("unused"),
      isAbsolute: (p) => p.startsWith("/"),
      join: (...segments) => join(...segments),
      normalize: (p) => p,
      parse: () => ({ root: "/", dir: "/", base: "", ext: "", name: "" }),
      relative: () => "",
      resolve: (...segments) => resolve(...segments),
      resolveWithin: () => Option.none(),
      toFileUrl: () => Effect.die("unused"),
      toNamespacedPath: (p) => p,
    }),
  );

  return Layer.mergeAll(fsLayer, pathLayer);
}

describe("@devtools/core/node Effect workspace discovery", () => {
  it("resolves .git and workspaces package.json roots and returns null at filesystem root", () => {
    const files = new Map<string, string | Error>([
      [
        "/repo-pkg/package.json",
        JSON.stringify({ name: "root", workspaces: ["packages/*"] }),
      ],
      ["/malformed/package.json", "{ invalid json"],
      ["/unreadable/package.json", new Error("EACCES")],
      ["/no-workspaces/package.json", JSON.stringify({ name: "app" })],
    ]);
    const dirs = new Set([
      "/repo-git/.git",
      "/repo-git/packages/core",
      "/dir-as-pkg/package.json",
    ]);
    const layer = makeMemoryFsLayer(files, dirs);

    expect(
      Effect.runSync(
        findWorkspaceRootEffect("/repo-git/packages/core").pipe(
          Effect.provide(layer),
        ),
      ),
    ).toBe("/repo-git");
    expect(
      Effect.runSync(
        findWorkspaceRootEffect("/repo-pkg/apps/api").pipe(
          Effect.provide(layer),
        ),
      ),
    ).toBe("/repo-pkg");
    expect(
      Effect.runSync(
        findWorkspaceRootEffect("/malformed").pipe(Effect.provide(layer)),
      ),
    ).toBeNull();
    expect(
      Effect.runSync(
        findWorkspaceRootEffect("/unreadable").pipe(Effect.provide(layer)),
      ),
    ).toBeNull();
    expect(
      Effect.runSync(
        findWorkspaceRootEffect("/dir-as-pkg").pipe(Effect.provide(layer)),
      ),
    ).toBeNull();
    expect(
      Effect.runSync(
        findWorkspaceRootEffect("/no-workspaces").pipe(Effect.provide(layer)),
      ),
    ).toBeNull();
  });

  it("defaults startDir to process.cwd() when omitted", () => {
    const repoRoot = resolve(import.meta.dir, "../../..");
    const gitDir = join(repoRoot, ".git");
    const layer = makeMemoryFsLayer(new Map(), new Set([gitDir]));
    expect(
      Effect.runSync(findWorkspaceRootEffect().pipe(Effect.provide(layer))),
    ).toBe(repoRoot);
  });
});

describe("@devtools/core/node ConfigProvider and runtime config loader", () => {
  it("normalizeOptionalEnvString and readOptionalEnvStrings trim values and map blanks to undefined", () => {
    expect(normalizeOptionalEnvString(undefined)).toBeUndefined();
    expect(normalizeOptionalEnvString("")).toBeUndefined();
    expect(normalizeOptionalEnvString("   ")).toBeUndefined();
    expect(normalizeOptionalEnvString("  /tmp/bin  ")).toBe("/tmp/bin");

    expect(
      readOptionalEnvStrings(
        {
          EMPTY: "",
          BLANK: "   ",
          SET: "  value  ",
        },
        ["EMPTY", "BLANK", "SET", "MISSING"] as const,
      ),
    ).toEqual({
      EMPTY: undefined,
      BLANK: undefined,
      SET: "value",
      MISSING: undefined,
    });
  });

  it("createEnvConfigProvider preserves empty strings instead of treating them as missing", () => {
    const provider = createEnvConfigProvider({ EMPTY_KEY: "" });
    const exit = Effect.runSyncExit(
      Effect.gen(function* () {
        return yield* Config.String("EMPTY_KEY");
      }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, provider)),
    );
    expect(exit._tag).toBe("Success");
    if (exit._tag === "Success") {
      expect(exit.value).toBe("");
    }
  });

  it("loadRuntimeConfig resolves defaults, trimmed env values, ephemeral port 0, and explicit overrides", () => {
    expect(Effect.runSync(loadRuntimeConfig({ env: {} }))).toEqual({
      host: "127.0.0.1",
      port: 4000,
    });

    expect(
      Effect.runSync(
        loadRuntimeConfig({
          env: {
            HOST: "  0.0.0.0  ",
            PORT: "  0  ",
            DEVTOOLS_STATIC_DIR: "  ./public  ",
          },
        }),
      ),
    ).toEqual({
      host: "0.0.0.0",
      port: 0,
      staticDir: "./public",
    });

    expect(
      Effect.runSync(
        loadRuntimeConfig({
          env: {
            HOST: "bad-host",
            PORT: "not-a-port",
            DEVTOOLS_STATIC_DIR: "",
          },
          host: "localhost",
          port: 65535,
          staticDir: "./override",
        }),
      ),
    ).toEqual({
      host: "localhost",
      port: 65535,
      staticDir: "./override",
    });
  });

  it("loadRuntimeConfig rejects empty, whitespace-only, malformed, and out-of-range values with RuntimeConfigError", () => {
    const failures: Array<{
      label: string;
      input: Parameters<typeof loadRuntimeConfig>[0];
      expectedSubstring: string;
    }> = [
      {
        label: "empty HOST",
        input: { env: { HOST: "" } },
        expectedSubstring: 'HOST=""',
      },
      {
        label: "whitespace HOST",
        input: { env: { HOST: "   " } },
        expectedSubstring: 'HOST="   "',
      },
      {
        label: "empty PORT",
        input: { env: { PORT: "" } },
        expectedSubstring: 'PORT=""',
      },
      {
        label: "whitespace PORT",
        input: { env: { PORT: "   " } },
        expectedSubstring: 'PORT="   "',
      },
      {
        label: "negative PORT",
        input: { env: { PORT: "-1" } },
        expectedSubstring: 'PORT="-1"',
      },
      {
        label: "overflow PORT",
        input: { env: { PORT: "65536" } },
        expectedSubstring: 'PORT="65536"',
      },
      {
        label: "decimal PORT",
        input: { env: { PORT: "3000.5" } },
        expectedSubstring: 'PORT="3000.5"',
      },
      {
        label: "hex PORT",
        input: { env: { PORT: "0x10" } },
        expectedSubstring: 'PORT="0x10"',
      },
      {
        label: "empty staticDir",
        input: { env: { DEVTOOLS_STATIC_DIR: "" } },
        expectedSubstring: "DEVTOOLS_STATIC_DIR",
      },
      {
        label: "whitespace staticDir",
        input: { env: { DEVTOOLS_STATIC_DIR: "   " } },
        expectedSubstring: "DEVTOOLS_STATIC_DIR",
      },
      {
        label: "override host",
        input: { env: {}, host: "   ", hostOptionLabel: "--host" },
        expectedSubstring: '--host "   "',
      },
      {
        label: "override port",
        input: { env: {}, port: -1 },
        expectedSubstring: 'port number "-1"',
      },
      {
        label: "override staticDir",
        input: { env: {}, staticDir: "" },
        expectedSubstring: "staticDir",
      },
    ];

    for (const testCase of failures) {
      const exit = Effect.runSyncExit(loadRuntimeConfig(testCase.input));
      expect(exit._tag, testCase.label).toBe("Failure");
      if (exit._tag === "Failure") {
        const failure = exit.cause.reasons.find(
          (reason) => reason._tag === "Fail",
        );
        expect(failure?._tag, testCase.label).toBe("Fail");
        if (failure?._tag === "Fail") {
          expect(failure.error, testCase.label).toBeInstanceOf(
            RuntimeConfigError,
          );
          expect(failure.error.code, testCase.label).toBe(
            "RUNTIME_CONFIG_ERROR",
          );
          expect(failure.error.message, testCase.label).toContain(
            testCase.expectedSubstring,
          );
        }
      }
    }
  });
});

describe("@devtools/core/node observability helpers", () => {
  it("resolveObservabilityConfig defaults to silent pretty mode and treats empty/whitespace env values as unset", () => {
    expect(Effect.runSync(resolveObservabilityConfig({}))).toEqual({
      logLevel: "None",
      logFormat: "pretty",
    });
    expect(
      Effect.runSync(
        resolveObservabilityConfig({
          DEVTOOLS_LOG_LEVEL: "   ",
          DEVTOOLS_LOG_FORMAT: "",
        }),
      ),
    ).toEqual({
      logLevel: "None",
      logFormat: "pretty",
    });
  });

  it("resolveObservabilityConfig parses case-insensitive levels and formats and rejects invalid values", () => {
    expect(
      Effect.runSync(
        resolveObservabilityConfig({
          DEVTOOLS_LOG_LEVEL: "  debug ",
          DEVTOOLS_LOG_FORMAT: " JSON ",
        }),
      ),
    ).toEqual({
      logLevel: "Debug",
      logFormat: "json",
    });

    const cases = [
      {
        label: "invalid DEVTOOLS_LOG_LEVEL",
        env: { DEVTOOLS_LOG_LEVEL: "verbose" },
        key: "DEVTOOLS_LOG_LEVEL",
        value: "verbose",
        allowed: "All, Fatal, Error, Warn, Info, Debug, Trace, None",
      },
      {
        label: "invalid DEVTOOLS_LOG_FORMAT",
        env: { DEVTOOLS_LOG_FORMAT: "xml" },
        key: "DEVTOOLS_LOG_FORMAT",
        value: "xml",
        allowed: "pretty, json, logfmt",
      },
      {
        label: "inherited constructor key on DEVTOOLS_LOG_LEVEL",
        env: { DEVTOOLS_LOG_LEVEL: "constructor" },
        key: "DEVTOOLS_LOG_LEVEL",
        value: "constructor",
        allowed: "All, Fatal, Error, Warn, Info, Debug, Trace, None",
      },
      {
        label: "inherited __proto__ key on DEVTOOLS_LOG_LEVEL",
        env: { DEVTOOLS_LOG_LEVEL: "__proto__" },
        key: "DEVTOOLS_LOG_LEVEL",
        value: "__proto__",
        allowed: "All, Fatal, Error, Warn, Info, Debug, Trace, None",
      },
      {
        label: "inherited constructor key on DEVTOOLS_LOG_FORMAT",
        env: { DEVTOOLS_LOG_FORMAT: "constructor" },
        key: "DEVTOOLS_LOG_FORMAT",
        value: "constructor",
        allowed: "pretty, json, logfmt",
      },
      {
        label: "inherited __proto__ key on DEVTOOLS_LOG_FORMAT",
        env: { DEVTOOLS_LOG_FORMAT: "__proto__" },
        key: "DEVTOOLS_LOG_FORMAT",
        value: "__proto__",
        allowed: "pretty, json, logfmt",
      },
    ];

    for (const testCase of cases) {
      const exit = Effect.runSyncExit(resolveObservabilityConfig(testCase.env));
      expect(exit._tag, testCase.label).toBe("Failure");
      if (exit._tag === "Failure") {
        const failure = exit.cause.reasons.find(
          (reason) => reason._tag === "Fail",
        );
        expect(failure?._tag, testCase.label).toBe("Fail");
        if (failure?._tag === "Fail") {
          expect(failure.error, testCase.label).toBeInstanceOf(
            RuntimeConfigError,
          );
          expect(failure.error.code, testCase.label).toBe(
            "RUNTIME_CONFIG_ERROR",
          );
          expect(failure.error.message, testCase.label).toContain(testCase.key);
          expect(failure.error.message, testCase.label).toContain(
            testCase.value,
          );
          expect(failure.error.message, testCase.label).toContain(
            testCase.allowed,
          );
        }
      }
    }
  });

  it("createObservabilityLayer stays silent by default and routes pretty, json, and logfmt strictly to stderr", async () => {
    const silentResult = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Effect.logInfo("silent check").pipe(
          Effect.provide(
            createObservabilityLayer({ logLevel: "None", logFormat: "pretty" }),
          ),
        );
        return {
          logs: yield* TestConsole.logLines,
          errors: yield* TestConsole.errorLines,
        };
      }).pipe(Effect.provide(TestConsole.layer)),
    );
    expect(silentResult.logs).toEqual([]);
    expect(silentResult.errors).toEqual([]);

    for (const logFormat of ["pretty", "json", "logfmt"] as const) {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          yield* Effect.logInfo(`msg-${logFormat}`).pipe(
            Effect.provide(
              createObservabilityLayer({ logLevel: "Info", logFormat }),
            ),
          );
          return {
            logs: yield* TestConsole.logLines,
            errors: yield* TestConsole.errorLines,
          };
        }).pipe(Effect.provide(TestConsole.layer)),
      );
      expect(result.logs, logFormat).toEqual([]);
      expect(result.errors.length, logFormat).toBeGreaterThanOrEqual(1);
      const line = result.errors.map(String).join(" ");
      expect(line, logFormat).toContain(`msg-${logFormat}`);
      if (logFormat === "json") {
        expect(result.errors).toHaveLength(1);
        expect(() => {
          JSON.parse(line);
        }).not.toThrow();
      }
      if (logFormat === "logfmt") {
        expect(result.errors).toHaveLength(1);
        expect(line).toContain("level=INFO");
      }
    }
  });

  it("createObservabilityLayerFromEnv defaults to silent, mounts stderr loggers, and fails on invalid env values", async () => {
    const silentResult = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Effect.logInfo("omitted env silent").pipe(
          Effect.provide(createObservabilityLayerFromEnv()),
        );
        return {
          logs: yield* TestConsole.logLines,
          errors: yield* TestConsole.errorLines,
        };
      }).pipe(Effect.provide(TestConsole.layer)),
    );
    expect(silentResult.logs).toEqual([]);
    expect(silentResult.errors).toEqual([]);

    const jsonResult = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Effect.logInfo("from-env-json").pipe(
          Effect.provide(
            createObservabilityLayerFromEnv({
              DEVTOOLS_LOG_LEVEL: "Info",
              DEVTOOLS_LOG_FORMAT: "json",
            }),
          ),
        );
        return {
          logs: yield* TestConsole.logLines,
          errors: yield* TestConsole.errorLines,
        };
      }).pipe(Effect.provide(TestConsole.layer)),
    );
    expect(jsonResult.logs).toEqual([]);
    expect(jsonResult.errors).toHaveLength(1);
    const entry = jsonResult.errors[0];
    const line = (Array.isArray(entry) ? entry : [entry]).map(String).join(" ");
    expect(line).toContain("from-env-json");
    expect(() => {
      JSON.parse(line);
    }).not.toThrow();

    const exit = Effect.runSyncExit(
      Effect.logInfo("should-fail").pipe(
        Effect.provide(
          createObservabilityLayerFromEnv({
            DEVTOOLS_LOG_LEVEL: "constructor",
          }),
        ),
      ),
    );
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      const failure = exit.cause.reasons.find(
        (reason) => reason._tag === "Fail",
      );
      expect(failure?._tag).toBe("Fail");
      if (failure?._tag === "Fail") {
        expect(failure.error).toBeInstanceOf(RuntimeConfigError);
      }
    }
  });

  it("formats domain tracer span names under devtools.* namespaces", () => {
    expect(TRACER_SPAN_NAMESPACES).toEqual({
      browser: "devtools.browser",
      lighthouse: "devtools.lighthouse",
      db: "devtools.db",
    });
    expect(formatSpanName("browser", "detect")).toBe("devtools.browser.detect");
    expect(formatSpanName("lighthouse", "executeBatch")).toBe(
      "devtools.lighthouse.executeBatch",
    );
    expect(formatSpanName("db", "migrate")).toBe("devtools.db.migrate");
  });
});
