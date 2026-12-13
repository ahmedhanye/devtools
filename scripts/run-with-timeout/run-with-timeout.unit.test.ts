import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_TIMEOUT_SECONDS,
  TIMEOUT_EXIT_CODE,
  defaultRunCommand,
  killProcessTree,
  parseRunWithTimeoutArgs,
  runWithTimeout,
  runWithTimeoutMain,
} from "./run-with-timeout";

describe("parseRunWithTimeoutArgs", () => {
  test("uses default timeout and strips leading -- separator", () => {
    const parsed = parseRunWithTimeoutArgs(["--", "bun", "test", "--isolate"]);

    expect(parsed).toEqual({
      timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
      command: ["bun", "test", "--isolate"],
    });
  });

  test("accepts --timeout <seconds> before command", () => {
    const parsed = parseRunWithTimeoutArgs([
      "--timeout",
      "120",
      "--",
      "bun",
      "test",
    ]);

    expect(parsed).toEqual({
      timeoutSeconds: 120,
      command: ["bun", "test"],
    });
  });

  test("accepts --timeout=<seconds> without -- separator", () => {
    const parsed = parseRunWithTimeoutArgs([
      "--timeout=45.5",
      "bun",
      "--version",
    ]);

    expect(parsed).toEqual({
      timeoutSeconds: 45.5,
      command: ["bun", "--version"],
    });
  });

  test("throws when no command is provided", () => {
    expect(() => parseRunWithTimeoutArgs([])).toThrow(
      "Missing command to execute.",
    );
    expect(() => parseRunWithTimeoutArgs(["--timeout", "10", "--"])).toThrow(
      "Missing command to execute.",
    );
  });

  test("throws when timeout is missing or not a positive finite number", () => {
    expect(() => parseRunWithTimeoutArgs(["--timeout"])).toThrow(
      "Invalid timeout value",
    );
    expect(() =>
      parseRunWithTimeoutArgs(["--timeout=0", "echo", "hi"]),
    ).toThrow("Invalid timeout value");
    expect(() =>
      parseRunWithTimeoutArgs(["--timeout=-5", "echo", "hi"]),
    ).toThrow("Invalid timeout value");
    expect(() =>
      parseRunWithTimeoutArgs(["--timeout=abc", "echo", "hi"]),
    ).toThrow("Invalid timeout value");
  });
});

describe("killProcessTree", () => {
  test("sends signal to negative pid process group on POSIX platforms", async () => {
    const calls: Array<{ pid: number; signal: NodeJS.Signals }> = [];

    await killProcessTree(4242, "SIGTERM", {
      platform: "linux",
      killPid: (pid, signal) => {
        calls.push({ pid, signal });
      },
    });

    expect(calls).toEqual([{ pid: -4242, signal: "SIGTERM" }]);
  });

  test("ignores errors when POSIX process group has already exited", async () => {
    await expect(
      killProcessTree(4242, "SIGKILL", {
        platform: "darwin",
        killPid: () => {
          throw new Error("ESRCH");
        },
      }),
    ).resolves.toBeUndefined();
  });

  test("invokes taskkill with /T /F on Windows", async () => {
    const commands: string[][] = [];

    await killProcessTree(9876, "SIGTERM", {
      platform: "win32",
      runCommand: async (cmd) => {
        commands.push([...cmd]);
        return 0;
      },
    });

    expect(commands).toEqual([["taskkill", "/pid", "9876", "/T", "/F"]]);
  });

  test("ignores errors when Windows taskkill fails to spawn", async () => {
    await expect(
      killProcessTree(9876, "SIGTERM", {
        platform: "win32",
        runCommand: async () => {
          throw new Error("ENOENT");
        },
      }),
    ).resolves.toBeUndefined();
  });

  test("uses default platform and killPid when deps are omitted", async () => {
    const child = Bun.spawn(
      [process.execPath, "-e", "setTimeout(() => {}, 10000)"],
      {
        detached: true,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      },
    );

    await killProcessTree(child.pid, "SIGTERM");
    const exitCode = await child.exited;
    expect(exitCode).not.toBe(0);
  });
});

describe("defaultRunCommand", () => {
  test("spawns a command and resolves with its exit code", async () => {
    const exitCode = await defaultRunCommand([process.execPath, "-e", ""]);
    expect(exitCode).toBe(0);
  });
});

describe("runWithTimeout", () => {
  test("forwards zero and non-zero exit codes when command finishes before timeout", async () => {
    const ok = await runWithTimeout({
      command: [process.execPath, "-e", "process.exit(0)"],
    });
    const fail = await runWithTimeout({
      command: [process.execPath, "-e", "process.exit(7)"],
      timeoutSeconds: 10,
      platform: "win32",
    });

    expect(ok).toBe(0);
    expect(fail).toBe(7);
  });

  test("logs diagnostics, terminates process tree, and returns exit code 124 on timeout", async () => {
    const stderr: string[] = [];
    const signals: NodeJS.Signals[] = [];

    const code = await runWithTimeout({
      command: [process.execPath, "-e", "setTimeout(() => {}, 10000)"],
      timeoutSeconds: 0.05,
      killGraceMs: 500,
      writeStderr: (msg) => {
        stderr.push(msg);
      },
      killTree: async (pid, signal, deps) => {
        signals.push(signal);
        await killProcessTree(pid, signal, deps);
      },
    });

    expect(code).toBe(TIMEOUT_EXIT_CODE);
    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(stderr.join("")).toContain("TIMEOUT after 0.05s");
    expect(stderr.join("")).toContain("setTimeout");
  });

  test("kills surviving grandchildren that ignore SIGTERM when parent exits on timeout", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "run-with-timeout-"));
    const pidFile = path.join(tempDir, "grandchild.pid");
    let grandchildPid: number | undefined;
    const signals: NodeJS.Signals[] = [];

    try {
      const code = await runWithTimeout({
        command: [
          "sh",
          "-c",
          'sh -c \'trap "" TERM; echo $$ > "$1"; sleep 30\' _ "$1" & wait',
          "_",
          pidFile,
        ],
        timeoutSeconds: 0.3,
        killGraceMs: 5_000,
        killTree: async (pid, signal, deps) => {
          signals.push(signal);
          await killProcessTree(pid, signal, deps);
        },
      });

      expect(code).toBe(TIMEOUT_EXIT_CODE);
      expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
      expect(fs.existsSync(pidFile)).toBe(true);
      grandchildPid = Number(fs.readFileSync(pidFile, "utf8").trim());
      expect(Number.isInteger(grandchildPid) && grandchildPid > 0).toBe(true);

      // Wait briefly for init/subreaper to reap the SIGKILLed grandchild.
      let alive = true;
      for (let i = 0; i < 20; i += 1) {
        try {
          process.kill(grandchildPid, 0);
        } catch {
          alive = false;
          break;
        }
        await Bun.sleep(25);
      }
      expect(alive).toBe(false);
    } finally {
      if (grandchildPid !== undefined) {
        try {
          process.kill(grandchildPid, "SIGKILL");
        } catch {
          // Already exited.
        }
      }
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("escalates to SIGKILL after grace period when child ignores SIGTERM", async () => {
    const signals: NodeJS.Signals[] = [];

    const code = await runWithTimeout({
      command: [
        process.execPath,
        "-e",
        "process.on('SIGTERM', () => {}); setTimeout(() => {}, 10000);",
      ],
      // Allow generous startup margin so the child registers its SIGTERM handler before timeout.
      timeoutSeconds: 0.5,
      killGraceMs: 50,
      killTree: async (pid, signal, deps) => {
        signals.push(signal);
        await killProcessTree(pid, signal, deps);
      },
    });

    expect(code).toBe(TIMEOUT_EXIT_CODE);
    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
  });

  test("forwards SIGINT and SIGTERM to the child process tree and removes listeners", async () => {
    const sigintBefore = process.listenerCount("SIGINT");
    const sigtermBefore = process.listenerCount("SIGTERM");

    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      const forwarded: NodeJS.Signals[] = [];
      const runPromise = runWithTimeout({
        command: [process.execPath, "-e", "setTimeout(() => {}, 10000)"],
        timeoutSeconds: 10,
        killTree: async (pid, sig, deps) => {
          forwarded.push(sig);
          await killProcessTree(pid, sig, deps);
        },
      });

      process.emit(signal);
      const code = await runPromise;

      expect(code).not.toBe(0);
      expect(forwarded).toEqual([signal]);
      expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
      expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
    }
  });
});

describe("runWithTimeoutMain", () => {
  test("returns undefined when isMain is false", async () => {
    const result = await runWithTimeoutMain(false);
    expect(result).toBeUndefined();
  });

  test("runs parsed command and exits with returned status code", async () => {
    const exits: number[] = [];
    const result = await runWithTimeoutMain(
      true,
      ["--timeout", "5", "--", process.execPath, "-e", "process.exit(3)"],
      {
        exit: (code) => {
          exits.push(code);
        },
      },
    );

    expect(result).toBe(3);
    expect(exits).toEqual([3]);
  });

  test("prints error message and exits with 1 on invalid arguments", async () => {
    const stderr: string[] = [];
    const exits: number[] = [];

    const errorResult = await runWithTimeoutMain(true, ["--timeout=bad"], {
      writeStderr: (msg) => {
        stderr.push(msg);
      },
      exit: (code) => {
        exits.push(code);
      },
    });

    const nonErrorResult = await runWithTimeoutMain(
      true,
      ["--", process.execPath, "-e", ""],
      {
        run: async () => {
          // oxlint-disable-next-line typescript/only-throw-error -- Exercise non-Error catch formatting branch.
          throw "boom";
        },
        writeStderr: (msg) => {
          stderr.push(msg);
        },
        exit: (code) => {
          exits.push(code);
        },
      },
    );

    expect(errorResult).toBe(1);
    expect(nonErrorResult).toBe(1);
    expect(exits).toEqual([1, 1]);
    expect(stderr[0]).toContain("Invalid timeout value");
    expect(stderr[1]).toContain("boom");
  });
});
