import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { BunFileSystem, BunPath, BunServices } from "@effect/platform-bun";
import { Browser } from "@puppeteer/browsers";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import { ChildProcessSpawner } from "effect/process";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import {
  BrowserAbortedError,
  launchBrowserSession,
  resolveBrowserPathEffect,
} from "../src";
import {
  buildVersionCommand,
  getManagedCacheDir,
  probeAlternativeBrowsers,
  probeAlternativeBrowsersEffect,
  probeManagedCache,
  probeSystemInstallations,
  probeToolCaches,
  probeToolCachesEffect,
  verifyBrowserExecutable,
  verifyBrowserExecutableEffect,
} from "../src/detector";

describe("Browser Detector & Executable Verification", () => {
  const testDir = join(
    homedir(),
    ".devtools-test-detector-" + Math.random().toString(36).slice(2),
  );

  beforeEach(() => {
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  test("verifyBrowserExecutable succeeds and returns version for executable exiting 0", async () => {
    const mockBin = join(testDir, "mock-browser.sh");
    writeFileSync(mockBin, '#!/bin/sh\necho "Google Chrome 130.0.6723.69"\n');
    chmodSync(mockBin, 0o755);

    const result = await verifyBrowserExecutable(mockBin, 3000);
    expect(result.valid).toBe(true);
    expect(result.version).toBe("Google Chrome 130.0.6723.69");
  });

  test("verifyBrowserExecutable returns valid=false for non-existent binary", async () => {
    const result = await verifyBrowserExecutable(
      join(testDir, "non-existent-binary"),
      1000,
    );
    expect(result.valid).toBe(false);
    expect(result.version).toBeUndefined();
  });

  test("verifyBrowserExecutable returns valid=false for non-executable file", async () => {
    const mockBin = join(testDir, "mock-unexecutable");
    writeFileSync(mockBin, 'echo "test"');
    chmodSync(mockBin, 0o644);

    const result = await verifyBrowserExecutable(mockBin, 1000);
    expect(result.valid).toBe(false);
  });

  test("verifyBrowserExecutable returns valid=false for binary exiting non-zero", async () => {
    const mockBin = join(testDir, "mock-failing.sh");
    writeFileSync(mockBin, "#!/bin/sh\nexit 1\n");
    chmodSync(mockBin, 0o755);

    const result = await verifyBrowserExecutable(mockBin, 1000);
    expect(result.valid).toBe(false);
  });

  test("verifyBrowserExecutable returns valid=false when execution exceeds timeout", async () => {
    const mockBin = join(testDir, "mock-hanging.sh");
    writeFileSync(mockBin, "#!/bin/sh\nsleep 2\necho 'done'\n");
    chmodSync(mockBin, 0o755);

    const result = await verifyBrowserExecutable(mockBin, 100);
    expect(result.valid).toBe(false);
  });

  test("verifyBrowserExecutable force-kills candidates that ignore SIGTERM", async () => {
    const mockBin = join(testDir, "mock-ignore-sigterm.sh");
    writeFileSync(mockBin, '#!/bin/sh\ntrap "" TERM\nsleep 5\necho "done"\n');
    chmodSync(mockBin, 0o755);

    const startedAt = Date.now();
    const result = await verifyBrowserExecutable(mockBin, 50);
    const elapsedMs = Date.now() - startedAt;

    expect(result.valid).toBe(false);
    expect(elapsedMs).toBeLessThan(1500);
  });

  test("verifyBrowserExecutable does not deadlock when executable produces heavy stderr", async () => {
    const mockBin = join(testDir, "mock-noisy-stderr.sh");
    writeFileSync(
      mockBin,
      '#!/bin/sh\nfor i in $(seq 1 500); do echo "Diagnostic log line $i" >&2; done\necho "Google Chrome 132.0.0.0"\n',
    );
    chmodSync(mockBin, 0o755);

    const result = await verifyBrowserExecutable(mockBin, 3000);
    expect(result.valid).toBe(true);
    expect(result.version).toBe("Google Chrome 132.0.0.0");
  });

  test("getManagedCacheDir resolves DEVTOOLS_BROWSERS_DIR override or default", () => {
    expect(getManagedCacheDir({ DEVTOOLS_BROWSERS_DIR: "/custom/cache" })).toBe(
      "/custom/cache",
    );
    expect(getManagedCacheDir({})).toBe(
      join(homedir(), ".devtools", "browsers"),
    );
    expect(getManagedCacheDir({ DEVTOOLS_BROWSERS_DIR: "" })).toBe(
      join(homedir(), ".devtools", "browsers"),
    );
    expect(getManagedCacheDir({ DEVTOOLS_BROWSERS_DIR: "   " })).toBe(
      join(homedir(), ".devtools", "browsers"),
    );
  });

  test("probeSystemInstallations returns array without throwing even if none found", async () => {
    const installations = await probeSystemInstallations();
    expect(Array.isArray(installations)).toBe(true);

    const mockExe = join(testDir, "mock-system-chrome");
    writeFileSync(mockExe, "#!/bin/sh\nexit 0\n");
    chmodSync(mockExe, 0o755);

    const hit = await probeSystemInstallations(() => [
      mockExe,
      join(testDir, "nonexistent-system-chrome"),
    ]);
    expect(hit).toEqual([mockExe]);

    const errorResult = await probeSystemInstallations(() => {
      throw new Error("Launcher lookup failure");
    });
    expect(errorResult).toEqual([]);
  });

  test("probeAlternativeBrowsers returns array of existing browser paths", async () => {
    const altBrowsers = await probeAlternativeBrowsers();
    expect(Array.isArray(altBrowsers)).toBe(true);
  });

  test("probeManagedCache returns null when cache is empty", async () => {
    const result = await probeManagedCache(testDir);
    expect(result).toBeNull();
  });

  test("probeManagedCache falls back to getManagedCacheDir when cacheDir is empty or whitespace", async () => {
    const env = { DEVTOOLS_BROWSERS_DIR: join(testDir, "empty-cache") };
    const result1 = await probeManagedCache("", env);
    expect(result1).toBeNull();
    const result2 = await probeManagedCache("   ", env);
    expect(result2).toBeNull();
  });

  test("probeToolCaches discovers modern Playwright chrome-linux64 and chrome-headless-shell-linux64 binaries", async () => {
    const mockHome = join(testDir, "home");
    const localAppData = join(mockHome, "AppData", "Local");
    const playwrightDir = join(
      mockHome,
      process.platform === "darwin"
        ? "Library/Caches/ms-playwright"
        : process.platform === "win32"
          ? "AppData/Local/ms-playwright"
          : ".cache/ms-playwright",
      "chromium-1148",
      "chrome-linux64",
    );
    mkdirSync(playwrightDir, { recursive: true });
    const mockExecutable = join(playwrightDir, "chrome");
    writeFileSync(mockExecutable, "#!/bin/sh\necho 1\n");
    chmodSync(mockExecutable, 0o755);

    const candidates = await probeToolCaches(mockHome, {
      LOCALAPPDATA: localAppData,
    });
    const matched = candidates.find((c) => c.path === mockExecutable);
    expect(matched).toBeDefined();
    expect(matched?.source).toBe("playwright");
  });

  test("probeToolCaches discovers Playwright in PLAYWRIGHT_BROWSERS_PATH override", async () => {
    const customPlaywrightDir = join(testDir, "custom-pw");
    const browserDir = join(
      customPlaywrightDir,
      "chromium-2000",
      "chrome-linux",
    );
    mkdirSync(browserDir, { recursive: true });
    const mockExe = join(browserDir, "chrome");
    writeFileSync(mockExe, "#!/bin/sh\nexit 0\n");
    chmodSync(mockExe, 0o755);

    const candidates = await probeToolCaches(
      join(testDir, "nonexistent-home"),
      {
        PLAYWRIGHT_BROWSERS_PATH: customPlaywrightDir,
      },
    );
    const found = candidates.find((c) => c.path === mockExe);
    expect(found).toBeDefined();
    expect(found?.source).toBe("playwright");
  });

  test("probeToolCaches honors PLAYWRIGHT_BROWSERS_PATH=0 gracefully", async () => {
    const candidates = await probeToolCaches(
      join(testDir, "nonexistent-home"),
      {
        PLAYWRIGHT_BROWSERS_PATH: "0",
      },
    );
    expect(Array.isArray(candidates)).toBe(true);
  });

  test("probeToolCaches resolves relative PLAYWRIGHT_BROWSERS_PATH using INIT_CWD", async () => {
    const customPlaywrightDir = join(testDir, "init-cwd-base", "relative-pw");
    const browserDir = join(
      customPlaywrightDir,
      "chromium-2002",
      "chrome-linux",
    );
    mkdirSync(browserDir, { recursive: true });
    const mockExe = join(browserDir, "chrome");
    writeFileSync(mockExe, "#!/bin/sh\nexit 0\n");
    chmodSync(mockExe, 0o755);

    const candidates = await probeToolCaches(
      join(testDir, "nonexistent-home"),
      {
        INIT_CWD: join(testDir, "init-cwd-base"),
        PLAYWRIGHT_BROWSERS_PATH: "relative-pw",
      },
    );
    const found = candidates.find((c) => c.path === mockExe);
    expect(found).toBeDefined();
    expect(found?.source).toBe("playwright");
  });

  test("probeToolCaches discovers Playwright in XDG_CACHE_HOME on Linux", async () => {
    if (process.platform !== "linux") return;
    const customXdg = join(testDir, "custom-xdg");
    const browserDir = join(
      customXdg,
      "ms-playwright",
      "chromium-2001",
      "chrome-linux",
    );
    mkdirSync(browserDir, { recursive: true });
    const mockExe = join(browserDir, "chrome");
    writeFileSync(mockExe, "#!/bin/sh\nexit 0\n");
    chmodSync(mockExe, 0o755);

    const candidates = await probeToolCaches(
      join(testDir, "nonexistent-home"),
      {
        XDG_CACHE_HOME: customXdg,
      },
    );
    const found = candidates.find((c) => c.path === mockExe);
    expect(found).toBeDefined();
    expect(found?.source).toBe("playwright");
  });

  test("probeToolCaches discovers Puppeteer in PUPPETEER_CACHE_DIR override", async () => {
    const customPuppeteerDir = join(testDir, "custom-puppeteer");
    const browserDir = join(
      customPuppeteerDir,
      "chrome",
      "linux-130.0.6723.69",
      "chrome-linux64",
    );
    mkdirSync(browserDir, { recursive: true });
    const mockExe = join(browserDir, "chrome");
    writeFileSync(mockExe, "#!/bin/sh\nexit 0\n");
    chmodSync(mockExe, 0o755);

    const candidates = await probeToolCaches(
      join(testDir, "nonexistent-home"),
      {
        PUPPETEER_CACHE_DIR: customPuppeteerDir,
      },
    );
    const found = candidates.find((c) => c.path === mockExe);
    expect(found).toBeDefined();
    expect(found?.source).toBe("puppeteer");
  });

  test("probeAlternativeBrowsers evaluates paths for win32 platform", async () => {
    const candidates = await probeAlternativeBrowsers(
      {
        PROGRAMFILES: "C:\\CustomProgramFiles",
        "PROGRAMFILES(X86)": "C:\\CustomProgramFilesX86",
      },
      "win32",
    );
    expect(candidates).toBeArray();
  });

  test("probeAlternativeBrowsers evaluates paths for darwin platform", async () => {
    const candidates = await probeAlternativeBrowsers({}, "darwin");
    expect(candidates).toBeArray();
  });

  test("probeToolCaches falls back to cwd node_modules when PLAYWRIGHT_BROWSERS_PATH=0 cannot resolve playwright-core", async () => {
    const isolatedDir = join(testDir, "isolated-no-modules");
    mkdirSync(isolatedDir, { recursive: true });
    const candidates = await probeToolCaches(
      join(testDir, "nonexistent-home"),
      {
        INIT_CWD: isolatedDir,
        PLAYWRIGHT_BROWSERS_PATH: "0",
      },
    );
    expect(candidates).toBeArray();
  });

  test("probeAlternativeBrowsers accepts ProbeAlternativeBrowsersOptions seam", async () => {
    const candidatesLinux = await probeAlternativeBrowsers({
      seam: {
        platform: () => "linux",
        env: {},
      },
    });
    expect(candidatesLinux).toBeArray();

    const candidatesDarwin = await probeAlternativeBrowsers({
      platform: "darwin",
      env: {},
    });
    expect(candidatesDarwin).toBeArray();

    const candidatesWin32 = await probeAlternativeBrowsers({
      platform: "win32",
      env: {
        PROGRAMFILES: "C:\\Program Files",
      },
    });
    expect(candidatesWin32).toBeArray();

    const candidatesOverride = await probeAlternativeBrowsers(
      undefined,
      "darwin",
    );
    expect(candidatesOverride).toBeArray();
  });

  test("probeToolCaches evaluates win32 and darwin platform cache directories with seams", async () => {
    const mockHome = join(testDir, "win32-home");
    const localAppData = join(mockHome, "CustomAppData", "Local");
    const win32Candidates = await probeToolCaches(mockHome, {
      seam: {
        platform: () => "win32",
        env: { LOCALAPPDATA: localAppData },
      },
    });
    expect(win32Candidates).toBeArray();

    const win32FallbackCandidates = await probeToolCaches(mockHome, {
      seam: {
        platform: () => "win32",
        env: {},
      },
    });
    expect(win32FallbackCandidates).toBeArray();

    const darwinCandidates = await probeToolCaches(mockHome, {
      seam: {
        platform: () => "darwin",
        env: {},
      },
    });
    expect(darwinCandidates).toBeArray();
  });

  test("buildVersionCommand builds PowerShell command for Windows GUI binaries", () => {
    const cmd = buildVersionCommand(
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "win32",
    );
    expect(cmd[0]).toBe("powershell");
    expect(cmd[4]).toContain("VersionInfo.ProductVersion");
  });

  test("verifyBrowserExecutableEffect handles spawn failures, stream rejection, platform command selection, and TestClock timeout", async () => {
    const validScript = join(testDir, "echo-version.sh");
    writeFileSync(validScript, '#!/bin/sh\necho "130.0.0"\n');
    chmodSync(validScript, 0o755);

    const makeMockLayer = (
      spawn: ChildProcessSpawner.ChildProcessSpawner["Service"]["spawn"],
    ) =>
      Layer.mergeAll(
        BunFileSystem.layer,
        BunPath.layer,
        Layer.succeed(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(spawn),
        ),
      );

    // spawn failure
    const spawnFailLayer = makeMockLayer(() =>
      Effect.fail(
        PlatformError.systemError({
          _tag: "NotFound",
          module: "ChildProcess",
          method: "spawn",
          description: "spawn failed",
        }),
      ),
    );
    const resSpawnFail = await Effect.runPromise(
      verifyBrowserExecutableEffect(validScript, { timeoutMs: 1000 }).pipe(
        Effect.provide(spawnFailLayer),
      ),
    );
    expect(resSpawnFail.valid).toBe(false);

    // exitCode rejection
    const exitRejectLayer = makeMockLayer(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: Effect.fail(
            PlatformError.systemError({
              _tag: "Unknown",
              module: "ChildProcess",
              method: "exitCode",
              description: "proc exit error",
            }),
          ),
          exitStatus: Effect.never,
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.empty,
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      ),
    );
    const resStreamReject = await Effect.runPromise(
      verifyBrowserExecutableEffect(validScript, { timeoutMs: 1000 }).pipe(
        Effect.provide(exitRejectLayer),
      ),
    );
    expect(resStreamReject.valid).toBe(false);

    // platform seam flows into buildVersionCommand (win32 .exe uses powershell)
    const winExe = join(testDir, "chrome.exe");
    writeFileSync(winExe, "");
    chmodSync(winExe, 0o755);
    let capturedCommand = "";
    const winLayer = makeMockLayer((command) => {
      if (command._tag === "StandardCommand") {
        capturedCommand = command.command;
      }
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(2),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(0),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(new TextEncoder().encode("135.0.0.1\n")),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });
    const winResult = await Effect.runPromise(
      verifyBrowserExecutableEffect(winExe, {
        timeoutMs: 1000,
        platformName: "win32",
      }).pipe(Effect.provide(winLayer)),
    );
    expect(capturedCommand).toBe("powershell");
    expect(winResult).toEqual({ valid: true, version: "135.0.0.1" });

    // TestClock timeout interrupts hanging process and runs scope finalizer
    let scopeReleased = false;
    const inMemoryFs = FileSystem.layerNoop({
      stat: () =>
        Effect.succeed({
          type: "File" as const,
          mtime: Option.none(),
          atime: Option.none(),
          birthtime: Option.none(),
          dev: 0n,
          ino: Option.none(),
          mode: 0o100755,
          nlink: Option.none(),
          uid: Option.none(),
          gid: Option.none(),
          rdev: Option.none(),
          size: ByteSize.zero,
          blksize: Option.none(),
          blocks: Option.none(),
        }),
    });
    const hangingLayer = Layer.mergeAll(
      inMemoryFs,
      BunPath.layer,
      Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() =>
          Effect.acquireRelease(
            Effect.succeed(
              ChildProcessSpawner.makeHandle({
                pid: ChildProcessSpawner.ProcessId(3),
                exitCode: Effect.never,
                exitStatus: Effect.never,
                isRunning: Effect.succeed(true),
                kill: () => Effect.void,
                stdin: Sink.drain,
                stdout: Stream.never,
                stderr: Stream.empty,
                all: Stream.never,
                getInputFd: () => Sink.drain,
                getOutputFd: () => Stream.empty,
                unref: Effect.succeed(Effect.void),
              }),
            ),
            () =>
              Effect.sync(() => {
                scopeReleased = true;
              }),
          ),
        ),
      ),
      TestClock.layer(),
    );
    const timeoutResult = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          verifyBrowserExecutableEffect(validScript, { timeoutMs: 100 }),
        );
        yield* TestClock.adjust(100);
        return yield* Fiber.join(fiber);
      }).pipe(Effect.provide(hangingLayer)),
    );
    expect(timeoutResult).toEqual({ valid: false });
    expect(scopeReleased).toBe(true);
  });

  test("probeManagedCache discovers installed browsers via getInstalledBrowsers seam", async () => {
    const validExe = join(testDir, "cached-chrome.sh");
    writeFileSync(validExe, '#!/bin/sh\necho "Chrome 130.0.0"\n');
    chmodSync(validExe, 0o755);

    const invalidExe = join(testDir, "invalid-cached-chrome.sh");
    writeFileSync(invalidExe, "#!/bin/sh\nexit 1\n");
    chmodSync(invalidExe, 0o755);

    const mockBrowser = Browser.CHROME;

    const hit = await probeManagedCache(testDir, {
      getInstalledBrowsers: async () => [
        {
          executablePath: "/nonexistent/path/to/browser",
          buildId: "000.0.0",
          browser: mockBrowser,
        },
        {
          executablePath: invalidExe,
          buildId: "111.0.0",
          browser: mockBrowser,
        },
        {
          executablePath: validExe,
          buildId: "130.0.0",
          browser: mockBrowser,
        },
      ],
    });

    expect(hit).toBeDefined();
    expect(hit?.path).toBe(validExe);
    expect(hit?.version).toBe("Chrome 130.0.0");
  });

  test("probeManagedCache ignores ambient DEVTOOLS_BROWSERS_DIR without explicit env and honors explicit env seam", async () => {
    const originalEnv = process.env.DEVTOOLS_BROWSERS_DIR;
    const customDir = join(testDir, "ambient-browsers-dir");
    mkdirSync(customDir, { recursive: true });

    const mockExe = join(customDir, "ambient-chrome.sh");
    writeFileSync(mockExe, '#!/bin/sh\necho "Chrome 132.0.0"\n');
    chmodSync(mockExe, 0o755);

    const mockBrowser = Browser.CHROME;

    process.env.DEVTOOLS_BROWSERS_DIR = customDir;
    try {
      let ambientLookupDir: string | undefined;
      await probeManagedCache(undefined, {
        getInstalledBrowsers: async (opts) => {
          ambientLookupDir = opts.cacheDir;
          return [];
        },
      });
      expect(ambientLookupDir).not.toBe(customDir);

      let explicitLookupDir: string | undefined;
      const hit = await probeManagedCache(undefined, {
        env: { DEVTOOLS_BROWSERS_DIR: customDir },
        getInstalledBrowsers: async (opts) => {
          explicitLookupDir = opts.cacheDir;
          return [
            {
              executablePath: mockExe,
              buildId: "132.0.0",
              browser: mockBrowser,
            },
          ];
        },
      });

      expect(hit).toBeDefined();
      expect(hit?.path).toBe(mockExe);
      expect(explicitLookupDir).toBe(customDir);
    } finally {
      if (originalEnv !== undefined) {
        process.env.DEVTOOLS_BROWSERS_DIR = originalEnv;
      } else {
        delete process.env.DEVTOOLS_BROWSERS_DIR;
      }
    }
  });

  test("getManagedCacheDir ignores ambient DEVTOOLS_BROWSERS_DIR when env seam is omitted", () => {
    const originalEnv = process.env.DEVTOOLS_BROWSERS_DIR;
    process.env.DEVTOOLS_BROWSERS_DIR = "/ambient/cache/dir";
    try {
      expect(
        getManagedCacheDir({
          getInstalledBrowsers: async () => [],
        }),
      ).toBe(join(homedir(), ".devtools", "browsers"));
    } finally {
      if (originalEnv !== undefined) {
        process.env.DEVTOOLS_BROWSERS_DIR = originalEnv;
      } else {
        delete process.env.DEVTOOLS_BROWSERS_DIR;
      }
    }
  });

  test("getManagedCacheDir respects explicit DEVTOOLS_BROWSERS_DIR override with getInstalledBrowsers seam", () => {
    expect(
      getManagedCacheDir({
        DEVTOOLS_BROWSERS_DIR: "/override/cache/dir",
        getInstalledBrowsers: async () => [],
      }),
    ).toBe("/override/cache/dir");
  });

  test("probeToolCaches skips non-chromium Playwright directory entries and discovers chromium", async () => {
    const customPw = join(testDir, "ms-playwright-mixed");
    mkdirSync(join(customPw, "firefox-100"), { recursive: true });

    const chromeDir = join(customPw, "chromium-1000", "chrome-linux");
    mkdirSync(chromeDir, { recursive: true });
    const mockExe = join(chromeDir, "chrome");
    writeFileSync(mockExe, "#!/bin/sh\nexit 0\n");
    chmodSync(mockExe, 0o755);

    const headlessDir = join(
      customPw,
      "chromium_headless_shell-2000",
      "chrome-linux",
    );
    mkdirSync(headlessDir, { recursive: true });
    const mockHeadless = join(headlessDir, "headless_shell");
    writeFileSync(mockHeadless, "#!/bin/sh\nexit 0\n");
    chmodSync(mockHeadless, 0o755);

    const candidates = await probeToolCaches(join(testDir, "home"), {
      PLAYWRIGHT_BROWSERS_PATH: customPw,
    });
    expect(candidates).toBeArray();
    expect(candidates.some((c) => c.path === mockExe)).toBe(true);
    expect(candidates.some((c) => c.path === mockHeadless)).toBe(true);
  });

  test("probeToolCaches resolves default home from HOME environment seam when home argument is undefined", async () => {
    const customHome = join(testDir, "seam-home");
    const chromeDir = join(
      customHome,
      ".cache",
      "ms-playwright",
      "chromium-200",
      "chrome-linux",
    );
    mkdirSync(chromeDir, { recursive: true });
    const mockExe = join(chromeDir, "chrome");
    writeFileSync(mockExe, "#!/bin/sh\nexit 0\n");
    chmodSync(mockExe, 0o755);

    const candidates = await probeToolCaches(undefined, {
      seam: {
        platform: () => "linux",
        env: { HOME: customHome },
      },
    });

    expect(candidates.some((c) => c.path === mockExe)).toBe(true);
  });

  test("probeToolCaches falls back to ambient homedir when home and seam HOME are not set", async () => {
    const candidates = await probeToolCaches();
    expect(candidates).toBeArray();
  });

  test("verifyBrowserExecutable and probeManagedCache honor AbortSignal cancellation", async () => {
    const mockBin = join(testDir, "abortable-chrome.sh");
    writeFileSync(mockBin, "#!/bin/sh\nexec sleep 2\n");
    chmodSync(mockBin, 0o755);

    const preAborted = new AbortController();
    preAborted.abort();
    expect(
      await verifyBrowserExecutable(mockBin, 3000, preAborted.signal),
    ).toEqual({ valid: false });

    const inFlight = new AbortController();
    setTimeout(() => {
      inFlight.abort();
    }, 30);
    expect(
      await verifyBrowserExecutable(mockBin, 3000, inFlight.signal),
    ).toEqual({ valid: false });

    expect(
      await probeManagedCache(testDir, {}, 3000, preAborted.signal),
    ).toBeNull();

    const midCacheController = new AbortController();
    const fastBin = join(testDir, "fast-chrome.sh");
    writeFileSync(fastBin, '#!/bin/sh\necho "133.0.0"\n');
    chmodSync(fastBin, 0o755);
    const mockBrowser = Browser.CHROME;

    expect(
      await probeManagedCache(
        testDir,
        {
          getInstalledBrowsers: async () => {
            midCacheController.abort();
            return [
              {
                executablePath: fastBin,
                buildId: "133.0.0",
                browser: mockBrowser,
              },
            ];
          },
        },
        3000,
        midCacheController.signal,
      ),
    ).toBeNull();
  });

  test("resolveBrowserPathEffect aborts an active ChildProcess probe and cleans up the signal listener", async () => {
    const slowBin = join(testDir, "slow-version.sh");
    writeFileSync(slowBin, '#!/bin/sh\nsleep 2\necho "136.0.0"\n');
    chmodSync(slowBin, 0o755);

    const controller = new AbortController();
    const removeSpy = spyOn(controller.signal, "removeEventListener");
    const startedAt = Date.now();
    setTimeout(() => {
      controller.abort("cancel-probe");
    }, 40);

    const err = await Effect.runPromise(
      Effect.flip(
        resolveBrowserPathEffect({
          chromePath: slowBin,
          timeoutMs: 3000,
          signal: controller.signal,
        }),
      ).pipe(Effect.provide(BunServices.layer)),
    );
    const elapsedMs = Date.now() - startedAt;

    expect(err).toBeInstanceOf(BrowserAbortedError);
    expect(elapsedMs).toBeLessThan(1000);
    expect(removeSpy).toHaveBeenCalledTimes(1);
    removeSpy.mockRestore();
  });

  test("exercises real resolveBrowserPath and resolveChromeSandboxDisabled via launchBrowserSession", async () => {
    const mockBin = join(testDir, "mock-chrome.sh");
    writeFileSync(mockBin, '#!/bin/sh\necho "Google Chrome 136.0.7103.48"\n');
    chmodSync(mockBin, 0o755);

    let capturedChromePath: string | undefined;
    let capturedChromeFlags: string[] = [];
    let killed = false;

    {
      await using session = await launchBrowserSession(
        {
          chromePath: mockBin,
          cacheDir: testDir,
          env: { CI: "true" },
        },
        {
          launchChrome: async (opts) => {
            capturedChromePath = opts.chromePath;
            capturedChromeFlags = opts.chromeFlags;
            return {
              port: 43210,
              kill: async () => {
                killed = true;
              },
            };
          },
        },
      );

      expect(session.executablePath).toBe(mockBin);
      expect(session.version).toBe("Google Chrome 136.0.7103.48");
      expect(session.source).toBe("explicit");
      expect(session.port).toBe(43210);
      expect(capturedChromePath).toBe(mockBin);
      expect(capturedChromeFlags).toContain("--no-sandbox");
    }

    expect(killed).toBe(true);
  });

  test("probeAlternativeBrowsersEffect collects executable candidates and probeToolCachesEffect tolerates cache read errors", async () => {
    const edgeBin = "/usr/bin/microsoft-edge";
    const altLayer = Layer.mergeAll(
      FileSystem.layerNoop({
        exists: (p) => Effect.succeed(p === edgeBin),
        stat: (p) =>
          p === edgeBin
            ? Effect.succeed({
                type: "File" as const,
                mtime: Option.none(),
                atime: Option.none(),
                birthtime: Option.none(),
                dev: 0n,
                ino: Option.none(),
                mode: 0o755,
                nlink: Option.none(),
                uid: Option.none(),
                gid: Option.none(),
                rdev: Option.none(),
                size: ByteSize.bytes(10),
                blksize: Option.none(),
                blocks: Option.none(),
              })
            : Effect.fail(
                PlatformError.systemError({
                  _tag: "NotFound",
                  module: "FileSystem",
                  method: "stat",
                  pathOrDescriptor: p,
                }),
              ),
      }),
      BunPath.layer,
    );
    const alts = await Effect.runPromise(
      probeAlternativeBrowsersEffect({}, "linux").pipe(
        Effect.provide(altLayer),
      ),
    );
    expect(alts).toEqual([{ path: edgeBin, source: "edge" }]);

    const unsupportedAlts = await Effect.runPromise(
      probeAlternativeBrowsersEffect({}, "freebsd").pipe(
        Effect.provide(altLayer),
      ),
    );
    expect(unsupportedAlts).toEqual([]);

    const brokenCacheFile = join(testDir, "not-a-dir");
    writeFileSync(brokenCacheFile, "file");
    const brokenPwLayer = Layer.mergeAll(
      FileSystem.layerNoop({
        exists: () => Effect.succeed(true),
        readDirectory: () =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "readDirectory",
              pathOrDescriptor: "/broken",
            }),
          ),
      }),
      BunPath.layer,
    );
    const failedPw = await Effect.runPromise(
      probeToolCachesEffect(testDir, {
        env: { PUPPETEER_CACHE_DIR: brokenCacheFile },
      }).pipe(Effect.provide(brokenPwLayer)),
    );
    expect(failedPw).toEqual([]);
  });
});
