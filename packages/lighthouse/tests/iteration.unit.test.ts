import { describe, expect, it, spyOn } from "bun:test";
import { EventEmitter } from "node:events";

import type {
  BrowserResolution,
  ResolveBrowserOptions,
} from "@devtools/browser";
import { RuntimeConfigError } from "@devtools/core";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { ChildProcessSpawner } from "effect/process";

import {
  executeBatchWithPorts,
  executeBatchWithPortsEffect,
  type ExecuteIterationParams,
} from "../src/application";
import { AuditCancelledError } from "../src/contracts";
import type {
  LighthouseProgressEvent,
  RawLighthouseResult,
  SingleIterationResult,
} from "../src/contracts";
import { throwIfAborted } from "../src/domain";
import {
  buildLighthouseConfig,
  DESKTOP_THROTTLING,
  executeIteration,
  executeIterationEffect,
  extractReportStrings,
  mapLighthouseStatusToProgress,
  resetLighthouseRuntimeCache,
} from "../src/infra/runtime/iteration";
import { restoreLighthouseVirtualFs } from "../src/infra/runtime/virtual-fs";
import { executeLighthouseBatch } from "../src/wiring";

describe("Lighthouse Iteration Pure Configuration & Report Helpers", () => {
  it("buildLighthouseConfig constructs mobile and desktop configs with default 4 categories and throttling overrides", () => {
    const mobileCfg = buildLighthouseConfig({
      formFactor: "mobile",
      throttlingMethod: "simulate",
      categories: ["performance", "accessibility", "best-practices", "seo"],
    });
    expect(mobileCfg.extends).toBe("lighthouse:default");
    expect(mobileCfg.settings?.formFactor).toBe("mobile");
    expect(mobileCfg.settings?.throttlingMethod).toBe("simulate");
    expect(mobileCfg.settings?.onlyCategories).toEqual([
      "performance",
      "accessibility",
      "best-practices",
      "seo",
    ]);

    const desktopCfg = buildLighthouseConfig({
      formFactor: "desktop",
      throttlingMethod: "devtools",
      categories: ["performance"],
    });
    expect(desktopCfg.settings?.formFactor).toBe("desktop");
    expect(desktopCfg.settings?.throttlingMethod).toBe("devtools");
    expect(desktopCfg.settings?.throttling).toEqual(DESKTOP_THROTTLING);
    expect(desktopCfg.settings?.screenEmulation?.mobile).toBe(false);
  });

  it("extractReportStrings extracts reports and handles single-string fallback cleanly", () => {
    const lhr = {
      requestedUrl: "https://example.com",
      finalDisplayedUrl: "https://example.com/",
    };
    const reportJson = JSON.stringify(lhr, null, 2);
    const reportHtml = "<!doctype html><html><body>Report</body></html>";

    const arrayResult = extractReportStrings(lhr, [reportJson, reportHtml]);
    expect(arrayResult.reportJson).toBe(reportJson);
    expect(arrayResult.reportHtml).toBe(reportHtml);

    const fallbackReports = extractReportStrings(
      lhr,
      reportJson,
      () => "<html>rendered-fallback</html>",
    );
    expect(fallbackReports.reportJson).toBe(reportJson);
    expect(fallbackReports.reportHtml).toBe("<html>rendered-fallback</html>");

    const nonStringFallback = extractReportStrings(
      lhr,
      undefined as unknown as string,
      () => "<html>rendered-undefined</html>",
    );
    expect(nonStringFallback.reportJson).toBe(reportJson);
    expect(nonStringFallback.reportHtml).toBe(
      "<html>rendered-undefined</html>",
    );
  });

  it("AuditCancelledError and throwIfAborted enforce structured cancellation metadata", () => {
    const reason = new Error("shutdown requested");
    const err = new AuditCancelledError({
      message: "Audit stopped",
      cause: reason,
    });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("AuditCancelledError");
    expect(err.code).toBe("AUDIT_CANCELLED");
    expect(err.exitCode).toBe(1);
    expect(err.cause).toBe(reason);

    expect(() => {
      throwIfAborted(undefined);
    }).not.toThrow();

    const controller = new AbortController();
    expect(() => {
      throwIfAborted(controller.signal);
    }).not.toThrow();

    controller.abort(reason);
    let caught: unknown;
    try {
      throwIfAborted(controller.signal);
    } catch (thrown) {
      caught = thrown;
    }
    expect(caught).toBeInstanceOf(AuditCancelledError);
    expect((caught as AuditCancelledError).code).toBe("AUDIT_CANCELLED");
    expect((caught as AuditCancelledError).cause).toBe(reason);
  });
});

describe("executeBatchWithPorts & executeIteration option/abort seams", () => {
  const MOCK_BROWSER: BrowserResolution = {
    executablePath: "/mock/chromium",
    version: "Chromium 136.0.0",
    source: "explicit",
  };

  function makeSingleIterationResult(
    url = "https://example.com/",
  ): SingleIterationResult {
    const lhr: RawLighthouseResult = {
      finalDisplayedUrl: url,
      categories: {
        performance: { id: "performance", score: 0.92 },
        accessibility: { id: "accessibility", score: 1 },
        "best-practices": { id: "best-practices", score: 0.95 },
        seo: { id: "seo", score: 0.98 },
      },
      audits: {
        "first-contentful-paint": { numericValue: 750 },
        interactive: { numericValue: 1100 },
        "largest-contentful-paint": { numericValue: 1350 },
        "cumulative-layout-shift": { numericValue: 0.01 },
        "total-blocking-time": { numericValue: 40 },
        "speed-index": { numericValue: 1000 },
        "server-response-time": { numericValue: 35 },
      },
    };
    return {
      lhr,
      reportJson: JSON.stringify(lhr),
      reportHtml: "<html><body>ok</body></html>",
    };
  }

  it("aborts immediately after resolveBrowser returns normally when signal became aborted during resolution", async () => {
    const controller = new AbortController();
    let executorCalled = false;

    await expect(
      executeBatchWithPorts(
        {
          url: "https://example.com/",
          runs: 1,
          signal: controller.signal,
        },
        {
          resolveBrowser: async () => {
            controller.abort("cancelled during resolve");
            return MOCK_BROWSER;
          },
          executeIteration: async () => {
            executorCalled = true;
            return makeSingleIterationResult();
          },
        },
      ),
    ).rejects.toBeInstanceOf(AuditCancelledError);

    expect(executorCalled).toBe(false);
  });

  it("forwards env, signal, chromePath, and disableSandbox across resolveBrowser and executeIteration", async () => {
    const controller = new AbortController();
    const env = { CUSTOM_LH_ENV: "batch-val" };
    let capturedResolveOpts: ResolveBrowserOptions | undefined;
    let capturedIterParams: ExecuteIterationParams | undefined;

    const result = await executeBatchWithPorts(
      {
        url: "https://example.com/batch",
        runs: 1,
        chromePath: "/mock/chrome-bin",
        disableSandbox: false,
        env,
        signal: controller.signal,
      },
      {
        resolveBrowser: async (opts) => {
          capturedResolveOpts = opts;
          return MOCK_BROWSER;
        },
        executeIteration: async (params) => {
          capturedIterParams = params;
          return makeSingleIterationResult("https://example.com/batch");
        },
      },
    );

    expect(result.validatedUrl).toBe("https://example.com/batch");
    expect(capturedResolveOpts?.chromePath).toBe("/mock/chrome-bin");
    expect(capturedResolveOpts?.env).toEqual(env);
    expect(capturedResolveOpts?.signal).toBe(controller.signal);

    expect(capturedIterParams?.browser).toBe(MOCK_BROWSER);
    expect(capturedIterParams?.chromePath).toBe("/mock/chrome-bin");
    expect(capturedIterParams?.disableSandbox).toBe(false);
    expect(capturedIterParams?.env).toEqual(env);
    expect(capturedIterParams?.signal?.aborted).toBe(false);

    // After the batch finishes, the parent signal listener is detached so late aborts do not leak.
    controller.abort("late-stop");
    expect(capturedIterParams?.signal?.aborted).toBe(false);

    // While the iteration is in flight, aborting parent signal propagates to the linked executor signal.
    const liveController = new AbortController();
    let linkedSignalDuringRun: AbortSignal | undefined;
    await expect(
      executeBatchWithPorts(
        {
          url: "https://example.com/batch-abort",
          browser: MOCK_BROWSER,
          runs: 1,
          signal: liveController.signal,
        },
        {
          resolveBrowser: async () => MOCK_BROWSER,
          executeIteration: async (params) => {
            linkedSignalDuringRun = params.signal;
            liveController.abort("linked-stop");
            return makeSingleIterationResult("https://example.com/batch-abort");
          },
        },
      ),
    ).rejects.toBeInstanceOf(AuditCancelledError);
    expect(linkedSignalDuringRun?.aborted).toBe(true);
    expect(linkedSignalDuringRun?.reason).toBe("linked-stop");
  });

  it("executeIteration forwards env, chromePath, and signal to resolveBrowser and launchBrowserSession and always kills Chrome", async () => {
    const controller = new AbortController();
    const env = { CHROME_NO_SANDBOX: "1", TRACE_TAG: "iter" };
    let capturedResolveOpts: ResolveBrowserOptions | undefined;
    let capturedLaunchFlags: string[] = [];
    let killCount = 0;

    const fakeLhr: RawLighthouseResult = makeSingleIterationResult().lhr;

    const iterResult = await executeIteration(
      {
        url: "https://example.com/iter",
        formFactor: "mobile",
        throttlingMethod: "simulate",
        categories: ["performance"],
        chromePath: "/mock/iter-chrome",
        env,
        runIndex: 0,
        totalRuns: 1,
        signal: controller.signal,
      },
      {
        resolveBrowser: async (opts) => {
          capturedResolveOpts = opts;
          return MOCK_BROWSER;
        },
        launchChrome: async (opts) => {
          capturedLaunchFlags = opts.chromeFlags;
          return {
            port: 49333,
            kill: async () => {
              killCount += 1;
            },
          };
        },
        runLighthouse: async (_url, flags) => {
          expect(flags.port).toBe(49333);
          return {
            lhr: fakeLhr,
            report: [JSON.stringify(fakeLhr), "<html>iter</html>"],
          };
        },
      },
    );

    expect(iterResult.reportHtml).toBe("<html>iter</html>");
    expect(capturedResolveOpts?.chromePath).toBe("/mock/iter-chrome");
    expect(capturedResolveOpts?.env).toEqual(env);
    expect(capturedResolveOpts?.signal).toBe(controller.signal);
    expect(capturedLaunchFlags).toContain("--no-sandbox");
    expect(killCount).toBe(1);

    // Signal forwarded into launchBrowserSession kills active Chrome on abort during runLighthouse
    const abortController = new AbortController();
    let abortedKillCount = 0;
    await expect(
      executeIteration(
        {
          url: "https://example.com/abort",
          formFactor: "mobile",
          throttlingMethod: "simulate",
          categories: ["performance"],
          browser: MOCK_BROWSER,
          env: {},
          runIndex: 0,
          totalRuns: 1,
          signal: abortController.signal,
        },
        {
          launchChrome: async () => ({
            port: 49334,
            kill: async () => {
              abortedKillCount += 1;
            },
          }),
          runLighthouse: async () => {
            abortController.abort("stop mid-run");
            return {
              lhr: fakeLhr,
              report: [JSON.stringify(fakeLhr), "<html></html>"],
            };
          },
        },
      ),
    ).rejects.toBeInstanceOf(AuditCancelledError);

    expect(abortedKillCount).toBeGreaterThanOrEqual(1);
  });

  it("mapLighthouseStatusToProgress maps curated Lighthouse phases and ignores unrelated statuses", () => {
    expect(mapLighthouseStatusToProgress("Connecting to browser")).toEqual({
      stage: "navigating",
      message: "Connecting to headless Chrome",
    });
    expect(
      mapLighthouseStatusToProgress("Preparing network conditions"),
    ).toEqual({
      stage: "navigating",
      message: "Preparing browser cache and network conditions",
    });
    expect(mapLighthouseStatusToProgress("Cleaning browser cache")).toEqual({
      stage: "navigating",
      message: "Preparing browser cache and network conditions",
    });
    expect(mapLighthouseStatusToProgress("Getting artifact: Trace")).toEqual({
      stage: "analyzing",
      message: "Capturing page trace and artifacts",
    });
    expect(
      mapLighthouseStatusToProgress("Getting artifact: Accessibility"),
    ).toEqual({
      stage: "analyzing",
      message: "Collecting accessibility tree and DOM metrics",
    });
    expect(mapLighthouseStatusToProgress("Audit phase")).toEqual({
      stage: "analyzing",
      message: "Analyzing Core Web Vitals and running audits",
    });
    expect(
      mapLighthouseStatusToProgress("Analyzing and running audits..."),
    ).toEqual({
      stage: "analyzing",
      message: "Analyzing Core Web Vitals and running audits",
    });
    expect(
      mapLighthouseStatusToProgress("Auditing: Largest Contentful Paint"),
    ).toEqual({
      stage: "analyzing",
      message: "Analyzing Core Web Vitals and running audits",
    });
    expect(mapLighthouseStatusToProgress("Generating results...")).toEqual({
      stage: "analyzing",
      message: "Scoring categories and computing insights",
    });
    expect(
      mapLighthouseStatusToProgress("Navigating to https://example.com"),
    ).toBeNull();
  });

  it("executeIteration emits deduplicated curated milestones on live status events and detaches listener on error", async () => {
    const emitter = new EventEmitter();
    const events: LighthouseProgressEvent[] = [];
    const fakeLhr = makeSingleIterationResult().lhr;
    let capturedOutputFlag: unknown;

    const iterResult = await executeIteration(
      {
        url: "https://example.com/live",
        formFactor: "mobile",
        throttlingMethod: "simulate",
        categories: ["performance"],
        browser: MOCK_BROWSER,
        runIndex: 0,
        totalRuns: 3,
        onProgress: (event) => {
          events.push(event);
        },
      },
      {
        statusEvents: emitter,
        launchChrome: async () => ({
          port: 49335,
          kill: async () => {},
        }),
        runLighthouse: async (_url, flags) => {
          capturedOutputFlag = flags.output;
          expect(emitter.listenerCount("status")).toBe(1);
          emitter.emit("status", ["status", "Connecting to browser"]);
          emitter.emit("status", "not-an-array-status");
          emitter.emit("status", ["status", 123]);
          emitter.emit("status", ["status", "Cleaning browser cache"]);
          emitter.emit("status", ["status", "Preparing network conditions"]);
          emitter.emit("status", ["status", "Getting artifact: Trace"]);
          emitter.emit("status", ["status", "Getting artifact: DevtoolsLog"]);
          emitter.emit("status", ["status", "Getting artifact: Accessibility"]);
          emitter.emit("status", ["status", "Connecting to browser"]);
          emitter.emit("status", ["status", "Analyzing and running audits..."]);
          emitter.emit("status", [
            "status",
            "Auditing: First Contentful Paint",
          ]);
          emitter.emit("status", ["status", "Generating results..."]);
          return {
            lhr: fakeLhr,
            report: JSON.stringify(fakeLhr),
          };
        },
      },
    );

    expect(emitter.listenerCount("status")).toBe(0);
    expect(capturedOutputFlag).toBe("json");
    expect(iterResult.reportHtml).toBeUndefined();
    expect(events.map((e) => `${e.stage}:${e.message}`)).toEqual([
      "launching_browser:Launching headless Chromium (Chromium 136.0.0)",
      "navigating:Navigating to https://example.com/live",
      "navigating:Connecting to headless Chrome",
      "navigating:Preparing browser cache and network conditions",
      "analyzing:Capturing page trace and artifacts",
      "analyzing:Collecting accessibility tree and DOM metrics",
      "analyzing:Analyzing Core Web Vitals and running audits",
      "analyzing:Scoring categories and computing insights",
    ]);

    // Also detaches listener when runLighthouse throws
    await expect(
      executeIteration(
        {
          url: "https://example.com/fail",
          formFactor: "mobile",
          throttlingMethod: "simulate",
          categories: ["performance"],
          browser: MOCK_BROWSER,
          runIndex: 0,
          totalRuns: 1,
        },
        {
          statusEvents: emitter,
          launchChrome: async () => ({
            port: 49336,
            kill: async () => {},
          }),
          runLighthouse: async () => {
            expect(emitter.listenerCount("status")).toBe(1);
            throw new Error("boom");
          },
        },
      ),
    ).rejects.toThrow("boom");

    expect(emitter.listenerCount("status")).toBe(0);
  });

  it("executeBatchWithPorts emits generating_report once at the end and renders HTML once for the representative run", async () => {
    const events: LighthouseProgressEvent[] = [];
    let htmlRenderCount = 0;

    const batch = await executeBatchWithPorts(
      {
        url: "https://example.com/multi",
        runs: 3,
        onProgress: (event) => {
          events.push(event);
        },
      },
      {
        resolveBrowser: async () => MOCK_BROWSER,
        executeIteration: async (params) => {
          const base = makeSingleIterationResult("https://example.com/multi");
          params.onProgress?.({
            stage: "launching_browser",
            message: "Launching",
            runIndex: params.runIndex,
            totalRuns: params.totalRuns,
          });
          params.onProgress?.({
            stage: "navigating",
            message: "Navigating",
            runIndex: params.runIndex,
            totalRuns: params.totalRuns,
          });
          params.onProgress?.({
            stage: "analyzing",
            message: "Analyzing",
            runIndex: params.runIndex,
            totalRuns: params.totalRuns,
          });
          return {
            lhr: base.lhr,
            reportJson: base.reportJson,
          };
        },
        generateHtmlReport: () => {
          htmlRenderCount += 1;
          return "<html><body>representative-html</body></html>";
        },
      },
    );

    expect(htmlRenderCount).toBe(1);
    expect(batch.reportHtml).toBe(
      "<html><body>representative-html</body></html>",
    );
    expect(events.map((e) => e.stage)).toEqual([
      "locating_browser",
      "launching_browser",
      "navigating",
      "analyzing",
      "launching_browser",
      "navigating",
      "analyzing",
      "launching_browser",
      "navigating",
      "analyzing",
      "generating_report",
    ]);

    await expect(
      executeBatchWithPorts(
        {
          url: "https://example.com/html-fail",
          browser: MOCK_BROWSER,
          runs: 1,
        },
        {
          resolveBrowser: async () => MOCK_BROWSER,
          executeIteration: async () => {
            const base = makeSingleIterationResult(
              "https://example.com/html-fail",
            );
            return {
              lhr: base.lhr,
              reportJson: base.reportJson,
            };
          },
          generateHtmlReport: async () => {
            throw new Error("html render failed");
          },
        },
      ),
    ).rejects.toThrow("html render failed");
  });

  it("executeIteration loads Lighthouse runtime with standalone virtual FS on cold start and emits loading message", async () => {
    const events: LighthouseProgressEvent[] = [];
    resetLighthouseRuntimeCache();
    restoreLighthouseVirtualFs();
    try {
      await expect(
        executeIteration(
          {
            url: "https://example.com/cold-load",
            formFactor: "mobile",
            throttlingMethod: "simulate",
            categories: ["performance"],
            runIndex: 0,
            totalRuns: 1,
            onProgress: (event) => {
              events.push(event);
            },
          },
          {
            isStandalone: true,
            resolveBrowser: async () => {
              throw new Error("stop-after-load");
            },
          },
        ),
      ).rejects.toThrow("stop-after-load");

      expect(events[0]).toMatchObject({
        stage: "locating_browser",
        message: "Loading Lighthouse runtime...",
      });
    } finally {
      resetLighthouseRuntimeCache();
      restoreLighthouseVirtualFs();
    }
  }, 15_000);

  it("executeIteration serializes lhr to JSON when runnerResult.report is omitted", async () => {
    const fakeLhr = makeSingleIterationResult(
      "https://example.com/no-report",
    ).lhr;
    const iterResult = await executeIteration(
      {
        url: "https://example.com/no-report",
        formFactor: "mobile",
        throttlingMethod: "simulate",
        categories: ["performance"],
        browser: MOCK_BROWSER,
        runIndex: 0,
        totalRuns: 1,
      },
      {
        launchChrome: async () => ({
          port: 49336,
          kill: async () => {},
        }),
        runLighthouse: async () => ({
          lhr: fakeLhr,
          report: undefined as unknown as string,
        }),
      },
    );
    expect(iterResult.reportJson).toBe(JSON.stringify(fakeLhr, null, 2));
    expect(iterResult.reportHtml).toBeUndefined();
  });

  it("interrupting executeBatchWithPortsEffect releases Chrome session and status listener immediately on the native Effect path", async () => {
    const emitter = new EventEmitter();
    const fakeLhr = makeSingleIterationResult().lhr;
    let killCount = 0;
    let runStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      runStarted = resolve;
    });
    let releaseRunner!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRunner = resolve;
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          executeBatchWithPortsEffect(
            {
              url: "https://example.com/interrupt",
              browser: MOCK_BROWSER,
              runs: 1,
            },
            {
              executeIteration,
              executeIterationEffect: (params) =>
                executeIterationEffect(params, {
                  statusEvents: emitter,
                  launchChrome: async () => ({
                    port: 49400,
                    kill: async () => {
                      killCount += 1;
                    },
                  }),
                  runLighthouse: async () => {
                    runStarted();
                    await gate;
                    return { lhr: fakeLhr, report: JSON.stringify(fakeLhr) };
                  },
                }),
              resolveBrowser: async () => MOCK_BROWSER,
            },
          ),
        );

        yield* Effect.promise(() => startedPromise);
        expect(emitter.listenerCount("status")).toBe(1);
        expect(killCount).toBe(0);

        yield* Fiber.interrupt(fiber);
        expect(killCount).toBe(1);
        expect(emitter.listenerCount("status")).toBe(0);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            FileSystem.layerNoop({}),
            Path.layer,
            Layer.succeed(
              ChildProcessSpawner.ChildProcessSpawner,
              ChildProcessSpawner.make(() => Effect.die("unused")),
            ),
          ),
        ),
      ),
    );

    releaseRunner();
  });

  it("interrupting executeBatchWithPortsEffect aborts custom Promise executor signal and awaits cleanup", async () => {
    let cleanupFinished = false;
    let executorAborted = false;
    let executorStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      executorStarted = resolve;
    });

    const parentController = new AbortController();
    const removeSpy = spyOn(parentController.signal, "removeEventListener");

    await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          executeBatchWithPortsEffect(
            {
              url: "https://example.com/interrupt-custom",
              browser: MOCK_BROWSER,
              runs: 1,
              signal: parentController.signal,
              executor: async (params) => {
                executorStarted();
                await new Promise<void>((resolve) => {
                  params.signal?.addEventListener(
                    "abort",
                    () => {
                      executorAborted = true;
                      setTimeout(() => {
                        cleanupFinished = true;
                        resolve();
                      }, 15);
                    },
                    { once: true },
                  );
                });
                throw new Error("cancelled");
              },
            },
            {
              executeIteration,
              resolveBrowser: async () => MOCK_BROWSER,
            },
          ),
        );

        yield* Effect.promise(() => startedPromise);
        yield* Fiber.interrupt(fiber);
        expect(executorAborted).toBe(true);
        expect(cleanupFinished).toBe(true);
      }),
    );

    expect(removeSpy).toHaveBeenCalledTimes(1);
    removeSpy.mockRestore();

    // Synchronous executor throw is propagated cleanly
    await expect(
      executeBatchWithPorts(
        {
          url: "https://example.com/sync-throw",
          browser: MOCK_BROWSER,
          runs: 1,
          executor: () => {
            throw new Error("sync executor failure");
          },
        },
        {
          executeIteration,
          resolveBrowser: async () => MOCK_BROWSER,
        },
      ),
    ).rejects.toThrow("sync executor failure");
  });

  it("executeBatchWithPorts uses Effect.whileLoop so huge runs invokes executor instead of throwing RangeError", async () => {
    let calledWithIndex: number | undefined;
    await expect(
      executeBatchWithPorts(
        {
          url: "https://example.com/huge-runs",
          browser: MOCK_BROWSER,
          runs: 4_294_967_296,
          executor: async (params) => {
            calledWithIndex = params.runIndex;
            throw new Error("stop-on-first-run");
          },
        },
        {
          executeIteration,
          resolveBrowser: async () => MOCK_BROWSER,
        },
      ),
    ).rejects.toThrow("stop-on-first-run");
    expect(calledWithIndex).toBe(0);
  });

  it("executeLighthouseBatch Promise adapter stays silent by default and honors DEVTOOLS_LOG_LEVEL and DEVTOOLS_LOG_FORMAT", async () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const logSpy = spyOn(console, "log").mockImplementation((...args) => {
      stdoutLines.push(args.map(String).join(" "));
    });
    const errorSpy = spyOn(console, "error").mockImplementation((...args) => {
      stderrLines.push(args.map(String).join(" "));
    });
    const fakeExecutor = async () =>
      makeSingleIterationResult("https://example.com/obs");

    try {
      await executeLighthouseBatch({
        url: "https://example.com/obs",
        browser: MOCK_BROWSER,
        runs: 1,
        executor: fakeExecutor,
      });
      expect(stdoutLines).toEqual([]);
      expect(stderrLines).toEqual([]);

      await executeLighthouseBatch({
        url: "https://example.com/obs",
        browser: MOCK_BROWSER,
        runs: 1,
        env: {
          DEVTOOLS_LOG_LEVEL: "Debug",
          DEVTOOLS_LOG_FORMAT: "json",
        },
        executor: fakeExecutor,
      });
      expect(stdoutLines).toEqual([]);
      expect(stderrLines.length).toBeGreaterThanOrEqual(1);
      const parsed = JSON.parse(stderrLines[0] ?? "{}") as {
        level?: string;
        message?: string;
      };
      expect(parsed.level).toBe("DEBUG");
      expect(parsed.message).toContain("Starting Lighthouse batch");
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
    }

    await expect(
      executeLighthouseBatch({
        url: "https://example.com/obs",
        browser: MOCK_BROWSER,
        runs: 1,
        env: { DEVTOOLS_LOG_LEVEL: "__proto__" },
        executor: fakeExecutor,
      }),
    ).rejects.toBeInstanceOf(RuntimeConfigError);
  });
});
