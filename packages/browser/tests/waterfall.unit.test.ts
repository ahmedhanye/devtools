import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { RuntimeConfigError } from "@devtools/core";
import { BunPath, BunServices } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { ChildProcessSpawner } from "effect/process";

import type { BrowserConfigSeam } from "../src/config";
import {
  BrowserAbortedError,
  BrowserNotFoundError,
  InvalidBrowserPathError,
} from "../src/errors";
import {
  getBrowserStatus,
  resolveBrowserPath,
  resolveBrowserPathEffect,
} from "../src/waterfall";

describe("Browser Resolution Waterfall", () => {
  const testDir = join(
    tmpdir(),
    ".devtools-test-waterfall-" + Math.random().toString(36).slice(2),
  );

  beforeEach(() => {
    mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  test("Tier 1: returns explicit resolution when valid --chrome-path is passed", async () => {
    const mockBin = join(testDir, "custom-chrome.sh");
    writeFileSync(mockBin, '#!/bin/sh\necho "Custom Chrome 120.0.0"\n');
    chmodSync(mockBin, 0o755);

    const resolution = await resolveBrowserPath({ chromePath: mockBin });
    expect(resolution.executablePath).toBe(mockBin);
    expect(resolution.version).toBe("Custom Chrome 120.0.0");
    expect(resolution.source).toBe("explicit");
  });

  test("Tier 1: respects DEVTOOLS_CHROME_PATH and CHROME_PATH environment variables", async () => {
    const mockBin = join(testDir, "env-chrome.sh");
    writeFileSync(mockBin, '#!/bin/sh\necho "Env Chrome 121.0.0"\n');
    chmodSync(mockBin, 0o755);

    const res1 = await resolveBrowserPath({
      env: { DEVTOOLS_CHROME_PATH: mockBin },
    });
    expect(res1.executablePath).toBe(mockBin);
    expect(res1.source).toBe("explicit");

    const res2 = await resolveBrowserPath({ env: { CHROME_PATH: mockBin } });
    expect(res2.executablePath).toBe(mockBin);
    expect(res2.source).toBe("explicit");
  });

  test("Tier 1: strictly throws InvalidBrowserPathError on non-existent explicit path and does NOT fall back", async () => {
    const missingPath = join(testDir, "missing-chrome");
    await expect(
      resolveBrowserPath({ chromePath: missingPath }),
    ).rejects.toThrow(InvalidBrowserPathError);
  });

  test("Tier 1: strictly throws InvalidBrowserPathError on non-executable or failing explicit path", async () => {
    const failingBin = join(testDir, "failing-chrome.sh");
    writeFileSync(failingBin, "#!/bin/sh\nexit 1\n");
    chmodSync(failingBin, 0o755);

    await expect(
      resolveBrowserPath({ chromePath: failingBin }),
    ).rejects.toThrow(InvalidBrowserPathError);
  });

  test("Tier 2: resolves from managed cache directory when present", async () => {
    const cacheDir = join(testDir, "managed-browsers");
    mkdirSync(cacheDir, { recursive: true });

    const mockHeadless = join(cacheDir, "mock-headless.sh");
    writeFileSync(
      mockHeadless,
      '#!/bin/sh\necho "Chrome for Testing 130.0.0"\n',
    );
    chmodSync(mockHeadless, 0o755);

    const resolution = await resolveBrowserPath(
      {
        cacheDir,
        env: {
          DEVTOOLS_BROWSERS_DIR: cacheDir,
          CHROME_PATH: undefined,
          DEVTOOLS_CHROME_PATH: undefined,
        },
      },
      {
        probeManagedCache: async () => ({
          path: mockHeadless,
          version: "Chrome for Testing 130.0.0",
        }),
      },
    );

    expect(resolution.executablePath).toBe(mockHeadless);
    expect(resolution.source).toBe("managed-cache");
  });

  test("Tier 2: probes system installations when managed cache is empty", async () => {
    const mockSysBin = join(testDir, "system-chromium.sh");
    writeFileSync(mockSysBin, '#!/bin/sh\necho "Chromium 129.0.0"\n');
    chmodSync(mockSysBin, 0o755);

    const resolution = await resolveBrowserPath(
      {
        env: { CHROME_PATH: undefined, DEVTOOLS_CHROME_PATH: undefined },
      },
      {
        probeManagedCache: async () => null,
        probeSystemInstallations: async () => [mockSysBin],
      },
    );

    expect(resolution.executablePath).toBe(mockSysBin);
    expect(resolution.source).toBe("system");
  });

  test("Tier 2: probes alternative browsers (edge and brave) when system chrome is absent", async () => {
    const mockEdgeBin = join(testDir, "microsoft-edge.sh");
    writeFileSync(mockEdgeBin, '#!/bin/sh\necho "Microsoft Edge 128.0.0"\n');
    chmodSync(mockEdgeBin, 0o755);

    const resolution = await resolveBrowserPath(
      {
        env: { CHROME_PATH: undefined, DEVTOOLS_CHROME_PATH: undefined },
      },
      {
        probeManagedCache: async () => null,
        probeSystemInstallations: async () => [],
        probeAlternativeBrowsers: async () => [
          { path: mockEdgeBin, source: "edge" },
        ],
      },
    );

    expect(resolution.executablePath).toBe(mockEdgeBin);
    expect(resolution.source).toBe("edge");
  });

  test("Tier 2: probes tool caches and resolves Playwright or Puppeteer browser candidate", async () => {
    const mockBin = join(testDir, "playwright-chrome.sh");
    writeFileSync(mockBin, '#!/bin/sh\necho "Chromium 128.0.0"\n');
    chmodSync(mockBin, 0o755);

    let passedSeam: BrowserConfigSeam | undefined;
    const resolution = await resolveBrowserPath(
      {
        env: {
          CHROME_PATH: undefined,
          DEVTOOLS_CHROME_PATH: undefined,
          CUSTOM_SEAM: "verified",
        },
      },
      {
        probeManagedCache: async () => null,
        probeSystemInstallations: async () => [],
        probeAlternativeBrowsers: async () => [],
        probeToolCaches: async (_target, seam) => {
          passedSeam = seam;
          return [
            {
              path: mockBin,
              source: "playwright",
            },
          ];
        },
      },
    );

    expect(resolution.executablePath).toBe(mockBin);
    expect(resolution.source).toBe("playwright");
    expect(passedSeam?.env?.CUSTOM_SEAM).toBe("verified");
  });

  test("Tier 3: throws BrowserNotFoundError with actionable remediation guidance when no browser is found", async () => {
    await expect(
      resolveBrowserPath(
        {
          env: { CHROME_PATH: undefined, DEVTOOLS_CHROME_PATH: undefined },
        },
        {
          probeManagedCache: async () => null,
          probeSystemInstallations: async () => [],
          probeAlternativeBrowsers: async () => [],
          probeToolCaches: async () => [],
        },
      ),
    ).rejects.toThrow(BrowserNotFoundError);

    let caught: unknown;
    try {
      await resolveBrowserPath(
        {
          env: { CHROME_PATH: undefined, DEVTOOLS_CHROME_PATH: undefined },
        },
        {
          probeManagedCache: async () => null,
          probeSystemInstallations: async () => [],
          probeAlternativeBrowsers: async () => [],
          probeToolCaches: async () => [],
        },
      );
    } catch (err: unknown) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toContain(
      "No Chromium-compatible browser found.",
    );
    expect((caught as Error).message).toContain(
      'Run "devtools browser install"',
    );
    expect((caught as Error).message).toContain(
      'or pass "--chrome-path <path>"',
    );
  });

  test("Tier 1: strictly throws InvalidBrowserPathError when explicit --chrome-path is empty or whitespace", async () => {
    let tier2Probed = false;
    await expect(
      resolveBrowserPath(
        { chromePath: "" },
        {
          probeManagedCache: async () => {
            tier2Probed = true;
            return null;
          },
        },
      ),
    ).rejects.toThrow(InvalidBrowserPathError);
    expect(tier2Probed).toBe(false);

    await expect(
      resolveBrowserPath(
        { chromePath: "   " },
        {
          probeManagedCache: async () => {
            tier2Probed = true;
            return null;
          },
        },
      ),
    ).rejects.toThrow(InvalidBrowserPathError);
    expect(tier2Probed).toBe(false);
  });

  test("Tier 1: empty DEVTOOLS_CHROME_PATH does not mask valid CHROME_PATH", async () => {
    const mockBin = join(testDir, "env-chrome-valid.sh");
    writeFileSync(mockBin, '#!/bin/sh\necho "Fallback Chrome 122.0.0"\n');
    chmodSync(mockBin, 0o755);

    const res = await resolveBrowserPath({
      env: {
        DEVTOOLS_CHROME_PATH: "",
        CHROME_PATH: mockBin,
      },
    });
    expect(res.executablePath).toBe(mockBin);
    expect(res.source).toBe("explicit");
  });

  test("getBrowserStatus returns found=true on success and actionable error with code on failure", async () => {
    const mockBin = join(testDir, "status-chrome.sh");
    writeFileSync(mockBin, '#!/bin/sh\necho "Chrome 130.0.0"\n');
    chmodSync(mockBin, 0o755);

    const foundStatus = await getBrowserStatus({ chromePath: mockBin });
    expect(foundStatus.found).toBe(true);
    if (foundStatus.found) {
      expect(foundStatus.path).toBe(mockBin);
      expect(foundStatus.version).toBe("Chrome 130.0.0");
      expect(foundStatus.source).toBe("explicit");
    }

    const missingStatus = await getBrowserStatus(
      {
        env: { CHROME_PATH: undefined, DEVTOOLS_CHROME_PATH: undefined },
      },
      {
        probeManagedCache: async () => null,
        probeSystemInstallations: async () => [],
        probeAlternativeBrowsers: async () => [],
        probeToolCaches: async () => [],
      },
    );
    expect(missingStatus.found).toBe(false);
    if (!missingStatus.found) {
      expect(missingStatus.code).toBe("BROWSER_NOT_FOUND");
      expect(missingStatus.error).toContain(
        "No Chromium-compatible browser found.",
      );
      expect(missingStatus.error).toContain('Run "devtools browser install"');
    }
  });

  test("Tier 2: forwards options.cacheDir and sanitized env to probeCache, preserving empty DEVTOOLS_BROWSERS_DIR fallback", async () => {
    let capturedCacheDir: string | undefined = "sentinel";
    let capturedEnv: Record<string, string | undefined> | undefined;

    const mockHeadless = join(testDir, "mock-cft.sh");
    writeFileSync(
      mockHeadless,
      '#!/bin/sh\necho "Chrome for Testing 131.0.0"\n',
    );
    chmodSync(mockHeadless, 0o755);

    const res = await resolveBrowserPath(
      {
        env: {
          DEVTOOLS_BROWSERS_DIR: "",
          CHROME_PATH: undefined,
          DEVTOOLS_CHROME_PATH: undefined,
        },
      },
      {
        probeManagedCache: async (cacheDir, env) => {
          capturedCacheDir = cacheDir;
          capturedEnv = env;
          return {
            path: mockHeadless,
            version: "Chrome for Testing 131.0.0",
          };
        },
      },
    );

    expect(capturedCacheDir).toBeUndefined();
    expect(capturedEnv?.DEVTOOLS_BROWSERS_DIR).toBe("");
    expect(res.executablePath).toBe(mockHeadless);
    expect(res.source).toBe("managed-cache");
  });

  test("getBrowserStatus handles unexpected errors gracefully", async () => {
    const status = await getBrowserStatus(
      {},
      {
        probeManagedCache: async () => {
          throw new Error("Unexpected disk corruption");
        },
      },
    );
    expect(status.found).toBe(false);
    if (!status.found) {
      expect(status.error).toBe("Unexpected disk corruption");
    }

    const stringStatus = await getBrowserStatus(
      {},
      {
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- intentionally tests non-Error string rejection handling
        probeManagedCache: () => Promise.reject("Raw string failure"),
      },
    );
    expect(stringStatus.found).toBe(false);
    if (!stringStatus.found) {
      expect(stringStatus.error).toBe("Raw string failure");
    }
  });

  test("resolveFromCandidates skips candidates that validate without a version string and resolves next candidate", async () => {
    const noVersionPath = join(testDir, "no-version.sh");
    writeFileSync(noVersionPath, "#!/bin/sh\nexit 0\n");
    chmodSync(noVersionPath, 0o755);

    const validCandidatePath = join(testDir, "valid-candidate.sh");
    writeFileSync(validCandidatePath, '#!/bin/sh\necho "132.0.0"\n');
    chmodSync(validCandidatePath, 0o755);

    const res = await resolveBrowserPath(
      {},
      {
        probeSystemInstallations: async () => [
          noVersionPath,
          validCandidatePath,
        ],
        verifyBrowserExecutable: async (p) =>
          p === validCandidatePath
            ? { valid: true, version: "132.0.0" }
            : { valid: true, version: "" },
        probeManagedCache: async () => null,
        probeAlternativeBrowsers: async () => [],
      },
    );
    expect(res.executablePath).toBe(validCandidatePath);
    expect(res.version).toBe("132.0.0");
  });

  test("rejects immediately and skips downstream probes when AbortSignal is aborted", async () => {
    const preAborted = new AbortController();
    preAborted.abort("stop-early");
    let probed = false;

    await expect(
      resolveBrowserPath(
        { signal: preAborted.signal },
        {
          probeManagedCache: async () => {
            probed = true;
            return null;
          },
        },
      ),
    ).rejects.toThrow("Browser resolution was aborted");
    expect(probed).toBe(false);

    const midController = new AbortController();
    const status = await getBrowserStatus(
      { signal: midController.signal },
      {
        probeManagedCache: async () => {
          midController.abort("mid-abort");
          return null;
        },
      },
    );
    expect(status.found).toBe(false);
    if (!status.found) {
      expect(status.error).toContain("aborted");
    }

    const mockBin = join(testDir, "aborted-candidate.sh");
    writeFileSync(mockBin, '#!/bin/sh\necho "132.0.0"\n');
    chmodSync(mockBin, 0o755);

    const tier2AbortOnValid = new AbortController();
    await expect(
      resolveBrowserPath(
        { signal: tier2AbortOnValid.signal },
        {
          probeManagedCache: async () => null,
          probeSystemInstallations: async () => [mockBin],
          verifyBrowserExecutable: async () => {
            tier2AbortOnValid.abort("mid-tier2-verify");
            return { valid: true, version: "132.0.0" };
          },
        },
      ),
    ).rejects.toThrow("Browser resolution was aborted");

    const tier2AbortSkipsDownstream = new AbortController();
    let alternativesCalled = false;
    let toolCachesCalled = false;
    await expect(
      resolveBrowserPath(
        { signal: tier2AbortSkipsDownstream.signal },
        {
          probeManagedCache: async () => null,
          probeSystemInstallations: async () => [mockBin],
          verifyBrowserExecutable: async () => {
            tier2AbortSkipsDownstream.abort("mid-tier2-fail");
            return { valid: false };
          },
          probeAlternativeBrowsers: async () => {
            alternativesCalled = true;
            return [];
          },
          probeToolCaches: async () => {
            toolCachesCalled = true;
            return [];
          },
        },
      ),
    ).rejects.toThrow("Browser resolution was aborted");
    expect(alternativesCalled).toBe(false);
    expect(toolCachesCalled).toBe(false);

    const abortDuringExplicit = new AbortController();
    await expect(
      resolveBrowserPath(
        { chromePath: mockBin, signal: abortDuringExplicit.signal },
        {
          verifyBrowserExecutable: async () => {
            abortDuringExplicit.abort();
            return { valid: true, version: "132.0.0" };
          },
        },
      ),
    ).rejects.toThrow("Browser resolution was aborted");

    const liveController = new AbortController();
    const fastOk = await resolveBrowserPath({
      chromePath: mockBin,
      signal: liveController.signal,
    });
    expect(fastOk.executablePath).toBe(mockBin);

    let receivedSignal: AbortSignal | undefined;
    const forwarded = await resolveBrowserPath(
      { chromePath: mockBin, signal: liveController.signal },
      {
        verifyBrowserExecutable: async (_path, _timeoutMs, sig) => {
          receivedSignal = sig;
          return { valid: true, version: "132.0.0" };
        },
      },
    );
    expect(forwarded.version).toBe("132.0.0");
    expect(receivedSignal).toBe(liveController.signal);
  });

  test("resolveBrowserPathEffect traverses default Effect probes and fails with BrowserNotFoundError when none exist", async () => {
    const emptyLayer = Layer.mergeAll(
      FileSystem.layerNoop({ exists: () => Effect.succeed(false) }),
      BunPath.layer,
      Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.die("unused")),
      ),
    );
    const err = await Effect.runPromise(
      Effect.flip(
        resolveBrowserPathEffect({
          env: {
            HOME: join(testDir, "no-home"),
            DEVTOOLS_BROWSERS_DIR: join(testDir, "no-cache"),
            XDG_CACHE_HOME: join(testDir, "no-xdg"),
            PUPPETEER_CACHE_DIR: join(testDir, "no-puppeteer"),
          },
        }),
      ).pipe(Effect.provide(emptyLayer)),
    );
    expect(err).toBeInstanceOf(BrowserNotFoundError);
  });

  test("resolveBrowserPathEffect supports omitted options against injected fake platform layers", async () => {
    const emptyLayer = Layer.mergeAll(
      FileSystem.layerNoop({ exists: () => Effect.succeed(false) }),
      BunPath.layer,
      Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() => Effect.die("unused")),
      ),
    );
    const err = await Effect.runPromise(
      Effect.flip(resolveBrowserPathEffect()).pipe(Effect.provide(emptyLayer)),
    );
    expect(err).toBeInstanceOf(BrowserNotFoundError);
  });

  test("getBrowserStatus maps unexpected non-abort failures via toBrowserStatusFailure", async () => {
    const status = await getBrowserStatus({
      get chromePath(): string {
        throw new Error("unexpected probe boom");
      },
    });
    expect(status.found).toBe(false);
    if (!status.found) {
      expect(status.error).toContain("unexpected probe boom");
    }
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

  test("resolveBrowserPath Promise adapter stays silent by default and honors DEVTOOLS_LOG_LEVEL and DEVTOOLS_LOG_FORMAT", async () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const logSpy = spyOn(console, "log").mockImplementation((...args) => {
      stdoutLines.push(args.map(String).join(" "));
    });
    const errorSpy = spyOn(console, "error").mockImplementation((...args) => {
      stderrLines.push(args.map(String).join(" "));
    });
    try {
      await resolveBrowserPath(
        {},
        {
          probeManagedCache: async () => ({
            path: "/mock/chrome",
            version: "136.0.0",
          }),
        },
      );
      expect(stdoutLines).toEqual([]);
      expect(stderrLines).toEqual([]);

      await resolveBrowserPath(
        {
          env: {
            DEVTOOLS_LOG_LEVEL: "Debug",
            DEVTOOLS_LOG_FORMAT: "json",
          },
        },
        {
          probeManagedCache: async () => ({
            path: "/mock/chrome",
            version: "136.0.0",
          }),
        },
      );
      expect(stdoutLines).toEqual([]);
      expect(stderrLines.length).toBeGreaterThanOrEqual(1);
      const parsed = JSON.parse(stderrLines[0] ?? "{}") as {
        level?: string;
        message?: string;
      };
      expect(parsed.level).toBe("DEBUG");
      expect(parsed.message).toContain("Resolved browser executable");
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }

    await expect(
      resolveBrowserPath(
        {
          env: { DEVTOOLS_LOG_LEVEL: "constructor" },
        },
        {
          probeManagedCache: async () => ({
            path: "/mock/chrome",
            version: "136.0.0",
          }),
        },
      ),
    ).rejects.toBeInstanceOf(RuntimeConfigError);
  });
});
