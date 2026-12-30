import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createBufferOutput } from "@devtools/core/node";
import { createManagedDatabase, type ManagedDatabase } from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import type {
  LighthouseRunRecord,
  NewLighthouseRunRecord,
  NormalizedLighthouseRun,
} from "@devtools/lighthouse/contracts";
import { createLighthouseStore } from "@devtools/lighthouse/wiring";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { runCli } from "../src/app";
import { createLazyLighthouseStoreEffect } from "../src/app/program";
import { runLighthouseAuditCommand } from "../src/commands/lighthouse/audit";
import { createLighthouseCliContext } from "../src/commands/lighthouse/context";
import { runLighthouseDiffCommand } from "../src/commands/lighthouse/diff";
import {
  InvalidBudgetRuleError,
  LighthouseOpenerError,
} from "../src/commands/lighthouse/errors";
import { stripAnsi } from "../src/commands/lighthouse/formatters/agent";
import { runLighthouseListCommand } from "../src/commands/lighthouse/list";
import {
  defaultIsHeadless,
  defaultSpawnOpenerEffect,
  runLighthouseOpenCommand,
  runLighthouseOpenCommandEffect,
} from "../src/commands/lighthouse/open";

const DEFAULT_SAMPLE_ROW: Omit<NewLighthouseRunRecord, "createdAt"> = {
  id: "11111111-2222-3333-4444-555555555555",
  url: "https://example.com/",
  finalUrl: "https://example.com/",
  formFactor: "mobile",
  throttlingMethod: "simulate",
  performanceScore: 90,
  accessibilityScore: 95,
  bestPracticesScore: 90,
  seoScore: 90,
  lcpMs: 1500,
  cls: 0.01,
  tbtMs: 100,
  fcpMs: 800,
  siMs: 1200,
  ttfbMs: 150,
  summaryJson: {
    lcpElement: null,
    lcpPhases: null,
    clsCulprits: [],
    insights: [],
    failedAudits: [],
    runWarnings: [],
    runtimeError: null,
    medianMetadata: null,
  },
  jsonReportPath: "/tmp/artifacts/report.json",
  htmlReportPath: "/tmp/artifacts/report.html",
  durationMs: 3000,
};

function makeSampleRow(
  overrides: Partial<NewLighthouseRunRecord> = {},
): NewLighthouseRunRecord {
  return {
    ...DEFAULT_SAMPLE_ROW,
    createdAt: new Date(),
    ...overrides,
  };
}

const mockNormalizedRun: NormalizedLighthouseRun = {
  requestedUrl: "https://example.com/",
  finalUrl: "https://example.com/",
  scores: {
    performanceScore: 85,
    accessibilityScore: 90,
    bestPracticesScore: 90,
    seoScore: 90,
  },
  metrics: {
    lcpMs: 2000,
    cls: 0.05,
    tbtMs: 150,
    fcpMs: 1000,
    siMs: 1800,
    ttfbMs: 100,
  },
  summary: {
    lcpElement: null,
    lcpPhases: null,
    clsCulprits: [],
    insights: [],
    failedAudits: [],
    runWarnings: [],
    runtimeError: null,
    medianMetadata: null,
  },
};

describe("CLI Lighthouse Command Surface (Unit)", () => {
  let managedDb: ManagedDatabase;
  let store: LighthouseStore;

  beforeEach(() => {
    managedDb = createManagedDatabase({ memory: true });
    store = createLighthouseStore({ db: managedDb.db });
  });

  afterEach(async () => {
    await managedDb.dispose();
  });

  describe("CLI Tree Registration", () => {
    test("runCli exposes lighthouse command and subcommands", async () => {
      const output = createBufferOutput();
      expect(
        await runCli(["bun", "devtools", "lighthouse", "--help"], {
          env: { NO_COLOR: "1" },
          output,
        }),
      ).toBe(0);
      const help = output.stdout.join("\n");
      expect(help).toContain("list");
      expect(help).toContain("diff");
      expect(help).toContain("open");
      expect(help).toContain("--agent");
      expect(help).toContain("--json");
      expect(help).toContain("--fail-under");
      expect(help).toContain("--runs");
      expect(help).toContain("--form-factor");
      expect(help).toContain("--throttling-method");
      expect(help).toContain("--chrome-path");
      expect(help).toContain("--no-sandbox");
      expect(help).toContain("--artifacts-dir");
      expect(help).toContain("--categories");
    });
  });

  describe("runLighthouseAuditCommand", () => {
    test("executes audit in terminal mode and outputs summary to stdout", async () => {
      const stdout: string[] = [];
      const stderr: string[] = [];

      await runLighthouseAuditCommand(
        "https://example.com/",
        {},
        {
          runAudit: async () => ({
            normalized: mockNormalizedRun,
            run: makeSampleRow() as LighthouseRunRecord,
            previousRun: null,
            representativeRunIndex: 0,
          }),
          log: (msg) => stdout.push(msg),
          writeStderr: (msg) => stderr.push(msg),
        },
      );

      const out = stdout.join("\n");
      expect(out).toContain("Lighthouse Audit Report:");
      expect(out).toContain("https://example.com/");
    });

    test("executes audit in --agent mode with zero ANSI output", async () => {
      const stdout: string[] = [];

      await runLighthouseAuditCommand(
        "https://example.com/",
        { agent: true },
        {
          runAudit: async () => ({
            normalized: mockNormalizedRun,
            run: makeSampleRow() as LighthouseRunRecord,
            previousRun: null,
            representativeRunIndex: 0,
          }),
          log: (msg) => stdout.push(msg),
        },
      );

      const out = stdout.join("\n");
      // oxlint-disable-next-line no-control-regex -- assert ANSI escape absence in agent output
      expect(/\u001b\[/.test(out)).toBe(false);
      expect(out).toContain("# Lighthouse Audit: https://example.com/");
      expect(out).toContain("## Core Web Vitals");
    });

    test("executes audit in --json mode", async () => {
      const stdout: string[] = [];

      await runLighthouseAuditCommand(
        "https://example.com/",
        { json: true },
        {
          runAudit: async () => ({
            normalized: mockNormalizedRun,
            run: makeSampleRow() as LighthouseRunRecord,
            previousRun: null,
            representativeRunIndex: 0,
          }),
          log: (msg) => stdout.push(msg),
        },
      );

      const out = stdout.join("\n");
      const parsed = JSON.parse(out) as {
        scores?: { performanceScore?: number };
      };
      expect(parsed.scores?.performanceScore).toBe(85);
    });

    test("evaluates --fail-under and returns 0 on pass", async () => {
      const exitCode = await runLighthouseAuditCommand(
        "https://example.com/",
        { failUnder: "perf:80" },
        {
          runAudit: async () => ({
            normalized: mockNormalizedRun,
            run: makeSampleRow() as LighthouseRunRecord,
            previousRun: null,
            representativeRunIndex: 0,
          }),
        },
      );

      expect(exitCode).toBe(0);
    });

    test("evaluates --fail-under and returns 1 on regression", async () => {
      const exitCode = await runLighthouseAuditCommand(
        "https://example.com/",
        { failUnder: "perf:95" },
        {
          runAudit: async () => ({
            normalized: mockNormalizedRun,
            run: makeSampleRow() as LighthouseRunRecord,
            previousRun: null,
            representativeRunIndex: 0,
          }),
        },
      );

      expect(exitCode).toBe(1);
    });

    test("catches execution error and returns 1", async () => {
      const stderr: string[] = [];

      const exitCode = await runLighthouseAuditCommand(
        "https://example.com/",
        {},
        {
          runAudit: async () => {
            throw new Error("Chromium launch failed");
          },
          writeStderr: (msg) => stderr.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(stderr.join("\n")).toContain("Chromium launch failed");
    });

    test("isolates stderr color formatting and respects options.env seam", async () => {
      const stderrInteractive: string[] = [];
      await runLighthouseAuditCommand(
        "https://example.com/",
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: true,
          writeStderr: (msg) => stderrInteractive.push(msg),
          runAudit: async () => {
            throw new Error("Audit execution failed");
          },
        },
      );
      expect(stderrInteractive.join("\n").includes("\x1b[")).toBe(true);
      expect(stderrInteractive.join("\n")).toContain("Audit execution failed");

      const stderrRedirected: string[] = [];
      await runLighthouseAuditCommand(
        "https://example.com/",
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: false,
          writeStderr: (msg) => stderrRedirected.push(msg),
          runAudit: async () => {
            throw new Error("Audit execution failed");
          },
        },
      );
      expect(stderrRedirected.join("\n").includes("\x1b[")).toBe(false);
      expect(stderrRedirected.join("\n")).toContain("Audit execution failed");

      const stderrNoColor: string[] = [];
      await runLighthouseAuditCommand(
        "https://example.com/",
        { env: { TERM: "xterm-256color", NO_COLOR: "1" } },
        {
          isStderrTTY: true,
          writeStderr: (msg) => stderrNoColor.push(msg),
          runAudit: async () => {
            throw new Error("Audit execution failed");
          },
        },
      );
      expect(stderrNoColor.join("\n").includes("\x1b[")).toBe(false);
      expect(stderrNoColor.join("\n")).toContain("Audit execution failed");
    });

    test("relays progress events to writeStderr and parses categories", async () => {
      const stderr: string[] = [];
      let capturedCategories: readonly string[] | undefined;

      await runLighthouseAuditCommand(
        "https://example.com/",
        { categories: "performance,seo" },
        {
          runAudit: async (opts) => {
            capturedCategories = opts.categories;
            opts.onProgress?.({
              stage: "analyzing",
              message: "Single run",
              runIndex: 0,
              totalRuns: 1,
            });
            opts.onProgress?.({
              stage: "analyzing",
              message: "Missing index",
              totalRuns: 2,
            });
            opts.onProgress?.({
              stage: "navigating",
              message: "Navigating to URL",
              runIndex: 0,
              totalRuns: 2,
            });
            return {
              normalized: mockNormalizedRun,
              run: makeSampleRow() as LighthouseRunRecord,
              previousRun: null,
              representativeRunIndex: 0,
            };
          },
          writeStderr: (msg) => stderr.push(msg),
        },
      );

      expect(capturedCategories).toEqual(["performance", "seo"]);
      const combinedStderr = stderr.join("\n");
      expect(combinedStderr).toContain("[lighthouse] [analyzing] Single run\n");
      expect(combinedStderr).toContain(
        "[lighthouse] [analyzing] Missing index\n",
      );
      expect(combinedStderr).not.toContain("(run 1/1)");
      expect(combinedStderr).not.toContain("NaN");
      expect(combinedStderr).toContain(
        "[lighthouse] [navigating] Navigating to URL (run 1/2)",
      );
    });

    test("appends budget evaluation to agent mode output", async () => {
      const stdout: string[] = [];

      const exitCode = await runLighthouseAuditCommand(
        "https://example.com/",
        { agent: true, failUnder: "perf:80" },
        {
          runAudit: async () => ({
            normalized: mockNormalizedRun,
            run: makeSampleRow() as LighthouseRunRecord,
            previousRun: null,
            representativeRunIndex: 0,
          }),
          log: (msg) => stdout.push(msg),
        },
      );

      expect(exitCode).toBe(0);
      const out = stdout.join("\n");
      expect(out).toContain("## Performance Budget");
      expect(out).toContain("| Metric | Target | Actual | Status |");
      // oxlint-disable-next-line no-control-regex -- assert ANSI escape absence in budget markdown output
      expect(/\u001b\[/.test(out)).toBe(false);
    });

    test("returns 1 on invalid budget rule syntax", async () => {
      const stderr: string[] = [];

      const exitCode = await runLighthouseAuditCommand(
        "https://example.com/",
        { failUnder: "invalid_rule" },
        {
          runAudit: async () => ({
            normalized: mockNormalizedRun,
            run: makeSampleRow() as LighthouseRunRecord,
            previousRun: null,
            representativeRunIndex: 0,
          }),
          writeStderr: (msg) => stderr.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(stderr.join("\n")).toContain("Error parsing budget rules");
    });

    test("returns 1 on invalid budget rule syntax upfront without invoking audit execution", async () => {
      let auditCalled = false;
      const stderr: string[] = [];

      const exitCode = await runLighthouseAuditCommand(
        "https://example.com/",
        { failUnder: "invalid_rule" },
        {
          runAudit: async () => {
            auditCalled = true;
            return {
              normalized: mockNormalizedRun,
              run: makeSampleRow() as LighthouseRunRecord,
              previousRun: null,
              representativeRunIndex: 0,
            };
          },
          writeStderr: (msg) => stderr.push(msg),
        },
      );

      expect(auditCalled).toBe(false);
      expect(exitCode).toBe(1);
      expect(stderr.join("\n")).toContain("Error parsing budget rules");
    });

    test("renders baseline header when runAudit returns a previousRun", async () => {
      const stdout: string[] = [];

      await runLighthouseAuditCommand(
        "http://example.com",
        {},
        {
          runAudit: async () => ({
            normalized: mockNormalizedRun,
            run: makeSampleRow({
              url: "http://example.com/",
            }) as LighthouseRunRecord,
            previousRun: makeSampleRow({
              id: "prev-111-222",
              url: "http://example.com/",
            }) as LighthouseRunRecord,
            representativeRunIndex: 0,
          }),
          log: (msg) => stdout.push(msg),
        },
      );

      expect(stdout.join("\n")).toContain("Baseline: Run prev-111");
    });

    test("forwards explicit options.signal via store.runAudit and returns 1 when store connection fails", async () => {
      const controller = new AbortController();
      let capturedSignal: AbortSignal | undefined;
      const stdout: string[] = [];
      const stderr: string[] = [];

      const exitCode = await runLighthouseAuditCommand(
        "https://example.com/",
        { json: true },
        {
          openStore: () => {
            throw new Error("DB unreachable");
          },
          error: (msg) => stderr.push(msg),
        },
      );
      expect(exitCode).toBe(1);
      expect(stderr.join("\n")).toContain("DB unreachable");

      await runLighthouseAuditCommand(
        "https://example.com/",
        { signal: controller.signal, json: true },
        {
          openStore: () => ({
            ...store,
            runAudit: async (opts) => {
              capturedSignal = opts.signal;
              return {
                normalized: mockNormalizedRun,
                run: makeSampleRow() as LighthouseRunRecord,
                previousRun: null,
                representativeRunIndex: 0,
              };
            },
          }),
          log: (msg) => stdout.push(msg),
        },
      );

      expect(capturedSignal).toBe(controller.signal);
      expect(
        (JSON.parse(stdout.join("\n")) as { requestedUrl?: string })
          .requestedUrl,
      ).toBe("https://example.com/");
    });

    test("forwards deps.signal and returns 130 when aborted", async () => {
      const controller = new AbortController();

      const abortedCode = await runLighthouseAuditCommand(
        "https://example.com/",
        {},
        {
          signal: controller.signal,
          runAudit: async (opts) => {
            expect(opts.signal).toBe(controller.signal);
            controller.abort(new Error("SIGTERM"));
            throw new Error("aborted during cleanup");
          },
          writeStderr: () => {},
        },
      );
      expect(abortedCode).toBe(130);

      const failCode = await runLighthouseAuditCommand(
        "https://example.com/",
        { failUnder: "perf:99" },
        {
          runAudit: async () => ({
            normalized: mockNormalizedRun,
            run: makeSampleRow() as LighthouseRunRecord,
            previousRun: null,
            representativeRunIndex: 0,
          }),
          log: () => {},
        },
      );
      expect(failCode).toBe(1);
    });

    test("validates list options before opening DB and returns 1 on query error", async () => {
      let openStoreCalls = 0;
      const errors: string[] = [];

      const badLimitCode = await runLighthouseListCommand(
        { limit: -1 },
        {
          openStore: () => {
            openStoreCalls += 1;
            return store;
          },
          error: (msg) => errors.push(msg),
        },
      );
      expect(openStoreCalls).toBe(0);
      expect(badLimitCode).toBe(1);

      const queryErrCode = await runLighthouseListCommand(
        {},
        {
          openStore: () => ({
            ...store,
            listRuns: async () => {
              throw new Error("boom");
            },
          }),
          error: () => {},
        },
      );
      expect(queryErrCode).toBe(1);
    });

    test("returns expected exit codes across runLighthouseDiffCommand and runLighthouseOpenCommand", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "order-open-1",
          htmlReportPath: "/tmp/order-open-report.html",
        }),
      );

      const diffFailCode = await runLighthouseDiffCommand(
        "missing-1",
        "missing-2",
        {},
        {
          openStore: () => store,
          error: () => {},
        },
      );
      expect(diffFailCode).toBe(1);

      const openSuccessCode = await runLighthouseOpenCommand(
        "order-open-1",
        {},
        {
          openStore: () => store,
          fileExists: () => true,
          isHeadless: () => true,
          log: () => {},
        },
      );
      expect(openSuccessCode).toBe(0);

      const openFailCode = await runLighthouseOpenCommand(
        "order-open-1",
        {},
        {
          openStore: () => store,
          fileExists: () => false,
          error: () => {},
        },
      );
      expect(openFailCode).toBe(1);
    });

    test("forwards --no-sandbox, explicit disableSandbox precedence, and audit options to runAudit", async () => {
      const capturedOptions: Array<Record<string, unknown>> = [];
      const mockResult = {
        normalized: mockNormalizedRun,
        run: makeSampleRow() as LighthouseRunRecord,
        previousRun: null,
        representativeRunIndex: 0,
      };

      await runLighthouseAuditCommand(
        "https://example.com/",
        {
          sandbox: false,
          runs: 3,
          formFactor: "desktop",
          throttlingMethod: "provided",
          categories: "performance, seo",
          chromePath: "/mock/chromium",
          artifactsDir: "/tmp/lh-artifacts",
          env: { CUSTOM_ENV: "1" },
          json: true,
        },
        {
          runAudit: async (opts) => {
            capturedOptions.push({ ...opts });
            return mockResult;
          },
          log: () => {},
        },
      );

      expect(capturedOptions[0]?.disableSandbox).toBe(true);
      expect(capturedOptions[0]?.runs).toBe(3);
      expect(capturedOptions[0]?.formFactor).toBe("desktop");
      expect(capturedOptions[0]?.throttlingMethod).toBe("provided");
      expect(capturedOptions[0]?.categories).toEqual(["performance", "seo"]);
      expect(capturedOptions[0]?.chromePath).toBe("/mock/chromium");
      expect(capturedOptions[0]?.artifactsDir).toBe("/tmp/lh-artifacts");
      expect(capturedOptions[0]?.env).toEqual({ CUSTOM_ENV: "1" });

      await runLighthouseAuditCommand(
        "https://example.com/",
        {
          disableSandbox: false,
          sandbox: false,
          json: true,
        },
        {
          runAudit: async (opts) => {
            capturedOptions.push({ ...opts });
            return mockResult;
          },
          log: () => {},
        },
      );

      expect(capturedOptions[1]?.disableSandbox).toBe(false);
    });
  });

  describe("runLighthouseListCommand", () => {
    test("lists historical runs in terminal mode", async () => {
      await store.insertRun(makeSampleRow({ id: "run-aaa-111" }));
      const stdout: string[] = [];

      await runLighthouseListCommand(
        {},
        {
          openStore: () => store,
          log: (msg) => stdout.push(msg),
        },
      );

      const out = stdout.join("\n");
      expect(out).toContain("run-aaa-");
      expect(out).toContain("https://example.com/");
    });

    test("lists historical runs in --json mode", async () => {
      await store.insertRun(makeSampleRow({ id: "run-bbb-222" }));
      const stdout: string[] = [];

      await runLighthouseListCommand(
        { json: true },
        {
          openStore: () => store,
          log: (msg) => stdout.push(msg),
        },
      );

      const parsed = JSON.parse(stdout.join("\n")) as Array<{ id?: string }>;
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed[0]?.id).toBe("run-bbb-222");
    });

    test("filters runs cleanly when valid formFactor mobile or desktop is passed", async () => {
      await store.insertRun(
        makeSampleRow({ id: "run-mob-1", formFactor: "mobile" }),
      );
      await store.insertRun(
        makeSampleRow({ id: "run-desk-2", formFactor: "desktop" }),
      );
      const desktopOut: string[] = [];
      await runLighthouseListCommand(
        { formFactor: "desktop", json: true },
        {
          openStore: () => store,
          log: (msg) => desktopOut.push(msg),
        },
      );
      const desktopParsed = JSON.parse(desktopOut.join("\n")) as Array<{
        id?: string;
      }>;
      expect(desktopParsed).toHaveLength(1);
      expect(desktopParsed[0]?.id).toBe("run-desk-2");

      const mobileOut: string[] = [];
      await runLighthouseListCommand(
        { formFactor: "mobile", json: true },
        {
          openStore: () => store,
          log: (msg) => mobileOut.push(msg),
        },
      );
      const mobileParsed = JSON.parse(mobileOut.join("\n")) as Array<{
        id?: string;
      }>;
      expect(mobileParsed).toHaveLength(1);
      expect(mobileParsed[0]?.id).toBe("run-mob-1");
    });

    test("returns 1 when database connection throws in list command", async () => {
      const origError = console.error;
      console.error = () => {};

      try {
        const exitCode = await runLighthouseListCommand(
          {},
          {
            openStore: () => {
              throw new Error("DB connection failure");
            },
          },
        );
        expect(exitCode).toBe(1);
      } finally {
        console.error = origError;
      }
    });

    test("returns 1 when listRuns throws in list command", async () => {
      const errors: string[] = [];

      const exitCode = await runLighthouseListCommand(
        {},
        {
          openStore: () => ({
            ...store,
            listRuns: async () => {
              throw new Error("Query execution error");
            },
          }),
          error: (msg) => errors.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(errors.join("\n")).toContain(
        "Error retrieving audit runs: Query execution error",
      );
    });

    test("returns 1 when limit is negative or invalid in list command", async () => {
      for (const badLimit of [-5, 1.5, Number.NaN]) {
        let openStoreCalls = 0;
        const errors: string[] = [];

        const exitCode = await runLighthouseListCommand(
          { limit: badLimit },
          {
            openStore: () => {
              openStoreCalls += 1;
              return store;
            },
            error: (msg) => errors.push(msg),
          },
        );

        expect(openStoreCalls).toBe(0);
        expect(exitCode).toBe(1);
        expect(errors.join("\n")).toContain(
          `Invalid limit "${badLimit}": must be a non-negative integer`,
        );
      }
    });

    test("forwards limit: 0 cleanly without fallback to default limit 10", async () => {
      await store.insertRun(makeSampleRow({ id: "run-zero-limit-1" }));
      let capturedLimit: number | undefined;
      let openStoreCalls = 0;
      const stdout: string[] = [];

      const exitCode = await runLighthouseListCommand(
        { limit: 0, json: true },
        {
          openStore: () => {
            openStoreCalls += 1;
            return {
              ...store,
              listRuns: (opts) => {
                capturedLimit = opts?.limit;
                return store.listRuns(opts);
              },
            };
          },
          log: (msg) => stdout.push(msg),
        },
      );

      expect(openStoreCalls).toBe(1);
      expect(capturedLimit).toBe(0);
      expect(exitCode).toBe(0);
      expect(JSON.parse(stdout.join("\n"))).toEqual([]);
    });

    test("returns 1 when form-factor is invalid in list command", async () => {
      let openStoreCalls = 0;
      const errors: string[] = [];

      const exitCode = await runLighthouseListCommand(
        { formFactor: "tablet" as never },
        {
          openStore: () => {
            openStoreCalls += 1;
            return store;
          },
          error: (msg) => errors.push(msg),
        },
      );

      expect(openStoreCalls).toBe(0);
      expect(exitCode).toBe(1);
      expect(errors.join("\n")).toContain(
        'Invalid form-factor "tablet": must be "mobile" or "desktop"',
      );
    });

    test("isolates stderr color formatting and respects options.env seam", async () => {
      const errorsInteractive: string[] = [];
      await runLighthouseListCommand(
        { env: { TERM: "xterm-256color" }, limit: -1 },
        {
          isStderrTTY: true,
          openStore: () => store,
          error: (msg) => errorsInteractive.push(msg),
        },
      );
      expect(errorsInteractive.join("\n").includes("\x1b[")).toBe(true);

      const errorsRedirected: string[] = [];
      await runLighthouseListCommand(
        { env: { TERM: "xterm-256color" }, limit: -1 },
        {
          isStderrTTY: false,
          openStore: () => store,
          error: (msg) => errorsRedirected.push(msg),
        },
      );
      expect(errorsRedirected.join("\n").includes("\x1b[")).toBe(false);

      const errorsNoColor: string[] = [];
      await runLighthouseListCommand(
        { env: { TERM: "xterm-256color", NO_COLOR: "1" }, limit: -1 },
        {
          isStderrTTY: true,
          openStore: () => store,
          error: (msg) => errorsNoColor.push(msg),
        },
      );
      expect(errorsNoColor.join("\n").includes("\x1b[")).toBe(false);
    });
  });

  describe("runLighthouseDiffCommand", () => {
    test("compares two runs and prints diff table", async () => {
      await store.insertRun(
        makeSampleRow({ id: "111111-aaa", performanceScore: 70 }),
      );
      await store.insertRun(
        makeSampleRow({ id: "222222-bbb", performanceScore: 85 }),
      );
      const stdout: string[] = [];

      await runLighthouseDiffCommand(
        "111111",
        "222222",
        {},
        {
          openStore: () => store,
          log: (msg) => stdout.push(msg),
        },
      );

      const out = stdout.join("\n");
      expect(out).toContain("111111");
      expect(out).toContain("222222");
      expect(out).toContain("+15");
    });

    test("compares two runs in --json mode", async () => {
      await store.insertRun(
        makeSampleRow({ id: "111111-aaa", performanceScore: 70 }),
      );
      await store.insertRun(
        makeSampleRow({ id: "222222-bbb", performanceScore: 85 }),
      );
      const stdout: string[] = [];

      await runLighthouseDiffCommand(
        "111111",
        "222222",
        { json: true },
        {
          openStore: () => store,
          log: (msg) => stdout.push(msg),
        },
      );

      const parsed = JSON.parse(stdout.join("\n")) as {
        baseline?: { id?: string };
        comparison?: { id?: string };
        deltas?: { scores?: { performanceScore?: number } };
      };
      expect(parsed.baseline?.id).toBe("111111-aaa");
      expect(parsed.comparison?.id).toBe("222222-bbb");
      expect(parsed.deltas?.scores?.performanceScore).toBe(15);
    });

    test("compares runs with insight audits and culprit deltas in terminal mode", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "333333-aaa",
          summaryJson: {
            lcpElement: null,
            lcpPhases: null,
            clsCulprits: [
              {
                element: {
                  selector: "#ad-banner",
                  snippet: null,
                  nodeLabel: null,
                  path: null,
                  lhId: null,
                  boundingRect: null,
                },
                score: 0.15,
                causes: [],
              },
            ],
            insights: [
              {
                id: "font-display",
                title: "Ensure text remains visible during webfont load",
                description: "Leverage font-display",
                score: 0.5,
                scoreDisplayMode: "numeric",
                displayValue: null,
                metricSavings: {},
                replacesAudits: [],
              },
            ],
            failedAudits: [],
            runWarnings: [],
            runtimeError: null,
            medianMetadata: null,
          },
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "444444-bbb",
          summaryJson: {
            lcpElement: null,
            lcpPhases: null,
            clsCulprits: [],
            insights: [
              {
                id: "render-blocking-resources",
                title: "Eliminate render-blocking resources",
                description: "Resources are blocking the first paint",
                score: 0.4,
                scoreDisplayMode: "numeric",
                displayValue: null,
                metricSavings: {},
                replacesAudits: [],
              },
            ],
            failedAudits: [],
            runWarnings: [],
            runtimeError: null,
            medianMetadata: null,
          },
        }),
      );
      const stdout: string[] = [];

      await runLighthouseDiffCommand(
        "333333",
        "444444",
        {},
        {
          openStore: () => store,
          log: (msg) => stdout.push(msg),
        },
      );

      const out = stripAnsi(stdout.join("\n"));
      expect(out).toContain("Insight Audits & Culprits:");
      expect(out).toContain(
        "Resolved: Ensure text remains visible during webfont load",
      );
      expect(out).toContain("Regressed: Eliminate render-blocking resources");
      expect(out).toContain("CLS Culprits Delta: -1");
    });

    test("compares runs with insight audits in --json mode", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "555555-aaa",
          summaryJson: {
            lcpElement: null,
            lcpPhases: null,
            clsCulprits: [],
            insights: [
              {
                id: "modern-image-formats",
                title: "Serve images in next-gen formats",
                description: "AVIF and WebP provide better compression",
                score: 0.2,
                scoreDisplayMode: "numeric",
                displayValue: null,
                metricSavings: {},
                replacesAudits: [],
              },
            ],
            failedAudits: [],
            runWarnings: [],
            runtimeError: null,
            medianMetadata: null,
          },
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "666666-bbb",
          summaryJson: {
            lcpElement: null,
            lcpPhases: null,
            clsCulprits: [],
            insights: [],
            failedAudits: [],
            runWarnings: [],
            runtimeError: null,
            medianMetadata: null,
          },
        }),
      );
      const stdout: string[] = [];

      await runLighthouseDiffCommand(
        "555555",
        "666666",
        { json: true },
        {
          openStore: () => store,
          log: (msg) => stdout.push(msg),
        },
      );

      const parsed = JSON.parse(stdout.join("\n")) as {
        deltas?: {
          insights?: {
            resolved?: Array<{ id?: string }>;
            regressed?: unknown[];
            clsCulpritDelta?: number | null;
          };
        };
      };
      expect(parsed.deltas?.insights?.resolved?.[0]?.id).toBe(
        "modern-image-formats",
      );
      expect(parsed.deltas?.insights?.regressed?.length).toBe(0);
      expect(parsed.deltas?.insights?.clsCulpritDelta).toBe(0);
    });

    test("handles malformed summaryJson gracefully in diff command", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "777777-aaa",
          summaryJson:
            "invalid-json" as unknown as typeof makeSampleRow extends (
              ...args: unknown[]
            ) => { summaryJson: infer T }
              ? T
              : never,
        }),
      );
      await store.insertRun(
        makeSampleRow({
          id: "888888-bbb",
          summaryJson: {
            lcpElement: null,
            lcpPhases: null,
            clsCulprits: [
              {
                element: {
                  selector: "main > div.ad-slot",
                  snippet: '<div class="ad-slot"></div>',
                  nodeLabel: "Ad Slot",
                  path: null,
                  lhId: null,
                  boundingRect: {
                    top: 0,
                    bottom: 100,
                    left: 0,
                    right: 320,
                    width: 320,
                    height: 100,
                  },
                },
                score: 0.2,
                causes: [],
              },
            ],
            insights: [
              {
                id: "modern-image-formats",
                title: "Improve image delivery",
                description: "Serve WebP/AVIF.",
                score: 0.2,
                scoreDisplayMode: "numeric",
                displayValue: "Est savings: 350 ms",
                metricSavings: { LCP: 350 },
                replacesAudits: [],
              },
            ],
            failedAudits: [],
            runWarnings: [],
            runtimeError: null,
            medianMetadata: null,
          },
        }),
      );

      const malformedToValidOut: string[] = [];
      await runLighthouseDiffCommand(
        "777777",
        "888888",
        { json: true },
        {
          openStore: () => store,
          log: (msg) => malformedToValidOut.push(msg),
        },
      );
      const parsedForward = JSON.parse(malformedToValidOut.join("\n")) as {
        deltas?: { insights?: unknown };
      };
      expect(parsedForward.deltas?.insights).toEqual({
        resolved: [],
        regressed: [],
        clsCulpritDelta: null,
      });

      const validToMalformedOut: string[] = [];
      await runLighthouseDiffCommand(
        "888888",
        "777777",
        { json: true },
        {
          openStore: () => store,
          log: (msg) => validToMalformedOut.push(msg),
        },
      );
      const parsedReverse = JSON.parse(validToMalformedOut.join("\n")) as {
        deltas?: { insights?: unknown };
      };
      expect(parsedReverse.deltas?.insights).toEqual({
        resolved: [],
        regressed: [],
        clsCulpritDelta: null,
      });
    });

    test("returns 1 when diff ID cannot be resolved", async () => {
      const errors: string[] = [];

      const exitCode = await runLighthouseDiffCommand(
        "invalid1",
        "invalid2",
        {},
        {
          openStore: () => store,
          error: (msg) => errors.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(errors.join("\n")).toContain("not found");
    });

    test("isolates stderr color formatting and respects options.env seam", async () => {
      const errorsInteractive: string[] = [];
      await runLighthouseDiffCommand(
        "invalid1",
        "invalid2",
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: true,
          openStore: () => store,
          error: (msg) => errorsInteractive.push(msg),
        },
      );
      expect(errorsInteractive.join("\n").includes("\x1b[")).toBe(true);

      const errorsRedirected: string[] = [];
      await runLighthouseDiffCommand(
        "invalid1",
        "invalid2",
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: false,
          openStore: () => store,
          error: (msg) => errorsRedirected.push(msg),
        },
      );
      expect(errorsRedirected.join("\n").includes("\x1b[")).toBe(false);

      const errorsNoColor: string[] = [];
      await runLighthouseDiffCommand(
        "invalid1",
        "invalid2",
        { env: { TERM: "xterm-256color", NO_COLOR: "1" } },
        {
          isStderrTTY: true,
          openStore: () => store,
          error: (msg) => errorsNoColor.push(msg),
        },
      );
      expect(errorsNoColor.join("\n").includes("\x1b[")).toBe(false);
    });

    test("returns 1 when database connection throws in diff command", async () => {
      const errors: string[] = [];

      const exitCode = await runLighthouseDiffCommand(
        "id1",
        "id2",
        {},
        {
          openStore: () => {
            throw new Error("DB connection failure");
          },
          error: (msg) => errors.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(errors.join("\n")).toContain("Error connecting to database");
    });
  });

  describe("runLighthouseOpenCommand", () => {
    test("prints file URI and returns 0 when running in headless environment", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "333333-ccc",
          htmlReportPath: "/tmp/fake-report.html",
        }),
      );
      const stdout: string[] = [];
      let openedPath: string | undefined;

      const exitCode = await runLighthouseOpenCommand(
        "333333",
        {},
        {
          openStore: () => store,
          fileExists: () => true,
          isHeadless: () => true,
          spawnOpener: (p) => {
            openedPath = p;
          },
          log: (msg) => stdout.push(msg),
        },
      );

      expect(openedPath).toBeUndefined();
      expect(stdout.join("\n")).toContain("file:///tmp/fake-report.html");
      expect(exitCode).toBe(0);
    });

    test("forwards options.env to isHeadless seam", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "open-env-111",
          htmlReportPath: "/tmp/report.html",
        }),
      );
      let capturedEnv:
        | NodeJS.ProcessEnv
        | Record<string, string | undefined>
        | undefined;
      const stdout: string[] = [];

      await runLighthouseOpenCommand(
        "open-env-111",
        { env: { CI: "true" } },
        {
          openStore: () => store,
          fileExists: () => true,
          isHeadless: (env) => {
            capturedEnv = env;
            return true;
          },
          log: (msg) => stdout.push(msg),
        },
      );

      expect(capturedEnv).toEqual({ CI: "true" });
      expect(stdout.join("\n")).toContain("file:///tmp/report.html");
    });

    test("invokes opener when not in headless environment", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "444444-ddd",
          htmlReportPath: "/tmp/fake-report.html",
        }),
      );
      let openedPath: string | undefined;

      await runLighthouseOpenCommand(
        "444444",
        {},
        {
          openStore: () => store,
          fileExists: () => true,
          isHeadless: () => false,
          spawnOpener: (p) => {
            openedPath = p;
          },
        },
      );

      expect(openedPath).toBe("/tmp/fake-report.html");
    });

    test("resolves latest run when id is omitted", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "555555-eee",
          htmlReportPath: "/tmp/latest-report.html",
        }),
      );
      let openedPath: string | undefined;

      await runLighthouseOpenCommand(
        undefined,
        {},
        {
          openStore: () => store,
          fileExists: () => true,
          isHeadless: () => false,
          spawnOpener: (p) => {
            openedPath = p;
          },
        },
      );

      expect(openedPath).toBe("/tmp/latest-report.html");
    });

    test("returns 1 when HTML report artifact is missing on disk", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "666666-fff",
          htmlReportPath: "/tmp/missing-report.html",
        }),
      );
      const errors: string[] = [];

      const exitCode = await runLighthouseOpenCommand(
        "666666",
        {},
        {
          openStore: () => store,
          fileExists: () => false,
          error: (msg) => errors.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(errors.join("\n")).toContain("Report artifact file not found");
    });

    test("returns 1 when database connection throws in open command", async () => {
      const errors: string[] = [];

      const exitCode = await runLighthouseOpenCommand(
        "id1",
        {},
        {
          openStore: () => {
            throw new Error("DB connection failure");
          },
          error: (msg) => errors.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(errors.join("\n")).toContain("Error connecting to database");
    });

    test("returns 1 when spawnOpener throws in open command", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "777777-ggg",
          htmlReportPath: "/tmp/report.html",
        }),
      );
      const errors: string[] = [];

      const exitCode = await runLighthouseOpenCommand(
        "777777",
        {},
        {
          openStore: () => store,
          fileExists: () => true,
          isHeadless: () => false,
          spawnOpener: () => {
            throw new Error("Opener spawn failed");
          },
          error: (msg) => errors.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(errors.join("\n")).toContain("Failed to launch browser viewer");
    });

    test("LighthouseOpenerError initializes with code and default exitCode", () => {
      const err = new LighthouseOpenerError({ message: "Viewer error" });
      expect(err.name).toBe("LighthouseOpenerError");
      expect(err.code).toBe("LIGHTHOUSE_OPENER_ERROR");
      expect(err.exitCode).toBe(1);
    });

    test("defaultIsHeadless detects headless environments correctly", () => {
      expect(defaultIsHeadless({ CI: "true" }, "linux")).toBe(true);
      expect(
        defaultIsHeadless({ CONTINUOUS_INTEGRATION: "true" }, "linux"),
      ).toBe(true);
      expect(defaultIsHeadless({}, "linux")).toBe(true);
      expect(defaultIsHeadless({ DISPLAY: ":0" }, "linux")).toBe(false);
      expect(defaultIsHeadless({ WAYLAND_DISPLAY: "wayland-0" }, "linux")).toBe(
        false,
      );
      expect(defaultIsHeadless({}, "darwin")).toBe(false);
      expect(defaultIsHeadless({}, "win32")).toBe(false);

      // Default env is empty (no ambient process.env read)
      expect(defaultIsHeadless()).toBe(defaultIsHeadless({}, process.platform));
    });

    test("defaultSpawnOpenerEffect spawns appropriate command per platform and calls handle.unref", async () => {
      const spawned: Array<{ cmd: string; args: string[]; detached: boolean }> =
        [];
      let unrefCalls = 0;

      const spawnerLayer = Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make((command) =>
          Effect.sync(() => {
            if (command._tag === "StandardCommand") {
              spawned.push({
                cmd: command.command,
                args: command.args.map((a) =>
                  typeof a === "string" ? a : "[redacted]",
                ),
                detached: Boolean(command.options.detached),
              });
            }
            return ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(1234),
              exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
              exitStatus: Effect.die("unused"),
              isRunning: Effect.succeed(false),
              kill: () => Effect.void,
              stdin: null as never,
              stdout: null as never,
              stderr: null as never,
              all: null as never,
              getInputFd: () => null as never,
              getOutputFd: () => null as never,
              unref: Effect.sync(() => {
                unrefCalls += 1;
                return Effect.void;
              }),
            });
          }),
        ),
      );

      await Effect.runPromise(
        defaultSpawnOpenerEffect("/path/to/report.html", "darwin").pipe(
          Effect.provide(spawnerLayer),
        ),
      );
      await Effect.runPromise(
        defaultSpawnOpenerEffect("/path/to/report.html", "win32").pipe(
          Effect.provide(spawnerLayer),
        ),
      );
      await Effect.runPromise(
        defaultSpawnOpenerEffect("/path/to/report.html", "linux").pipe(
          Effect.provide(spawnerLayer),
        ),
      );

      expect(spawned).toEqual([
        { cmd: "open", args: ["/path/to/report.html"], detached: true },
        {
          cmd: "cmd.exe",
          args: ["/c", "start", "", "/path/to/report.html"],
          detached: true,
        },
        { cmd: "xdg-open", args: ["/path/to/report.html"], detached: true },
      ]);
      expect(unrefCalls).toBe(3);
    });

    test("defaultSpawnOpenerEffect maps spawner failures to LighthouseOpenerError", async () => {
      const failingSpawnerLayer = Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "ChildProcess",
              method: "spawn",
              pathOrDescriptor: "xdg-open",
              description: "ENOENT: missing xdg-open",
            }),
          ),
        ),
      );

      await expect(
        Effect.runPromise(
          defaultSpawnOpenerEffect("/path/to/report.html", "linux").pipe(
            Effect.provide(failingSpawnerLayer),
          ),
        ),
      ).rejects.toThrow(LighthouseOpenerError);
    });

    test("runLighthouseOpenCommand returns 1 on unknown run ID", async () => {
      const errors: string[] = [];

      const exitCode = await runLighthouseOpenCommand(
        "non-existent-id",
        {},
        {
          openStore: () => store,
          error: (msg) => errors.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(errors.join("\n")).toContain("not found");
    });

    test("runLighthouseOpenCommand returns 1 on empty string run ID", async () => {
      const errors: string[] = [];

      const exitCode = await runLighthouseOpenCommand(
        "",
        {},
        {
          openStore: () => store,
          error: (msg) => errors.push(msg),
        },
      );

      expect(exitCode).toBe(1);
      expect(errors.join("\n")).toContain('Run ID prefix "" is too short');
    });

    test("runLighthouseOpenCommand returns 1 without calling process.exit", async () => {
      const exitSpy = spyOn(process, "exit").mockImplementation(
        (() => {}) as never,
      );
      try {
        const code = await runLighthouseOpenCommand(
          "non-existent-id",
          {},
          {
            openStore: () => store,
            error: () => {},
          },
        );
        expect(code).toBe(1);
        expect(exitSpy).not.toHaveBeenCalled();
      } finally {
        exitSpy.mockRestore();
      }
    });

    test("runLighthouseOpenCommand executes defaultIsHeadless with options.env when isHeadless is omitted", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "888888-hhh",
          htmlReportPath: "/tmp/report.html",
        }),
      );
      const stdout: string[] = [];

      const exitCode = await runLighthouseOpenCommand(
        "888888",
        { env: { CI: "true" } },
        {
          openStore: () => store,
          fileExists: () => true,
          log: (msg) => stdout.push(msg),
        },
      );

      expect(exitCode).toBe(0);
      expect(stdout.join("\n")).toContain("file:///tmp/report.html");
    });

    test("forwards options.env to openStore across createLighthouseCliContext and runLighthouseOpenCommand", async () => {
      const customEnv = { DEVTOOLS_DB_PATH: "/tmp/custom-env.sqlite" };
      let contextCapturedEnv: Record<string, string | undefined> | undefined;
      const ctx = createLighthouseCliContext(
        { env: customEnv },
        {
          openStore: (opts?: { env?: Record<string, string | undefined> }) => {
            contextCapturedEnv = opts?.env;
            return store;
          },
        },
      );
      await ctx.openStore();
      expect(contextCapturedEnv).toEqual(customEnv);

      let openCapturedEnv: Record<string, string | undefined> | undefined;
      await runLighthouseOpenCommand(
        "non-existent-id",
        { env: customEnv },
        {
          openStore: (opts?: { env?: Record<string, string | undefined> }) => {
            openCapturedEnv = opts?.env;
            return store;
          },
          error: () => {},
        },
      );
      expect(openCapturedEnv).toEqual(customEnv);

      // Missing openStore rejects with explicit composition-root requirement error
      const missingCtx = createLighthouseCliContext({}, {});
      await expect(missingCtx.openStore()).rejects.toThrow(
        "openStore dependency is required in Lighthouse CLI context",
      );

      // Composition-root lazy store path honors options.env
      const tempDir = mkdtempSync(join(tmpdir(), "devtools-cli-env-db-"));
      const customDbPath = join(tempDir, "isolated.db");
      try {
        const seededDb = createManagedDatabase({ path: customDbPath });
        try {
          const seededStore = createLighthouseStore({ db: seededDb.db });
          await seededStore.insertRun(
            makeSampleRow({
              id: "env-seed-111",
              htmlReportPath: "/tmp/env-seeded-report.html",
            }),
          );
        } finally {
          await seededDb.dispose();
        }
        const stdout: string[] = [];
        let openExitCode: number | undefined;
        const lazyStore = createLazyLighthouseStoreEffect({});

        try {
          openExitCode = await runLighthouseOpenCommand(
            "env-seed-111",
            { env: { DEVTOOLS_DB_PATH: customDbPath, CI: "true" } },
            {
              openStore: lazyStore.openStore,
              fileExists: () => true,
              log: (msg) => stdout.push(msg),
            },
          );
        } finally {
          await lazyStore.closeStore();
        }

        expect(openExitCode).toBe(0);
        expect(stdout.join("\n")).toContain(
          "file:///tmp/env-seeded-report.html",
        );
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    });

    test("isolates stdout and stderr color formatting in runLighthouseOpenCommand", async () => {
      await store.insertRun(
        makeSampleRow({
          id: "open-tty-111",
          htmlReportPath: "/tmp/open-tty-report.html",
        }),
      );

      // Case 1: stdout redirected (non-TTY), stderr is TTY -> plain stdout, colored stderr
      const stdoutRedirected: string[] = [];
      await runLighthouseOpenCommand(
        "open-tty-111",
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: true,
          isStdoutTTY: false,
          openStore: () => store,
          fileExists: () => true,
          isHeadless: () => false,
          spawnOpener: () => {},
          log: (msg) => stdoutRedirected.push(msg),
        },
      );
      expect(stdoutRedirected.join("\n").includes("\x1b[")).toBe(false);
      expect(stdoutRedirected.join("\n")).toContain(
        "Opening Lighthouse HTML report at:",
      );

      const stderrInteractive: string[] = [];
      await runLighthouseOpenCommand(
        "open-tty-111",
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: true,
          isStdoutTTY: false,
          openStore: () => store,
          fileExists: () => false,
          error: (msg) => stderrInteractive.push(msg),
        },
      );
      expect(stderrInteractive.join("\n").includes("\x1b[")).toBe(true);

      // Case 2: stdout is TTY, stderr redirected (non-TTY) -> colored stdout, plain stderr
      const stdoutInteractive: string[] = [];
      await runLighthouseOpenCommand(
        "open-tty-111",
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: false,
          isStdoutTTY: true,
          openStore: () => store,
          fileExists: () => true,
          isHeadless: () => false,
          spawnOpener: () => {},
          log: (msg) => stdoutInteractive.push(msg),
        },
      );
      expect(stdoutInteractive.join("\n").includes("\x1b[")).toBe(true);

      const stderrRedirected: string[] = [];
      await runLighthouseOpenCommand(
        "open-tty-111",
        { env: { TERM: "xterm-256color" } },
        {
          isStderrTTY: false,
          isStdoutTTY: true,
          openStore: () => store,
          fileExists: () => false,
          error: (msg) => stderrRedirected.push(msg),
        },
      );
      expect(stderrRedirected.join("\n").includes("\x1b[")).toBe(false);

      // Case 3: NO_COLOR disables stdout color even when isStdoutTTY is true
      const stdoutNoColor: string[] = [];
      await runLighthouseOpenCommand(
        "open-tty-111",
        { env: { TERM: "xterm-256color", NO_COLOR: "1" } },
        {
          isStdoutTTY: true,
          openStore: () => store,
          fileExists: () => true,
          isHeadless: () => false,
          spawnOpener: () => {},
          log: (msg) => stdoutNoColor.push(msg),
        },
      );
      expect(stdoutNoColor.join("\n").includes("\x1b[")).toBe(false);

      // Case 4: isTTY fallback & omitted-deps default on createLighthouseCliContext
      const ctxFallbackTrue = createLighthouseCliContext(
        { env: { TERM: "xterm-256color" } },
        { isTTY: true },
      );
      expect(ctxFallbackTrue.pcStdout.green("ok").includes("\x1b[")).toBe(true);

      const ctxFallbackFalse = createLighthouseCliContext(
        { env: { TERM: "xterm-256color" } },
        { isTTY: false },
      );
      expect(ctxFallbackFalse.pcStdout.green("ok").includes("\x1b[")).toBe(
        false,
      );

      const ctxDefault = createLighthouseCliContext(
        {
          env: { TERM: "xterm-256color" },
        },
        {},
      );
      expect(ctxDefault.pcStdout.green("ok").includes("\x1b[")).toBe(false);
    });

    test("InvalidBudgetRuleError preserves cause and runLighthouseOpenCommand handles opener and exists failures", async () => {
      const rootCause = new Error("bad syntax");
      const budgetErr = new InvalidBudgetRuleError({
        message: "Invalid rule",
        cause: rootCause,
      });
      expect(budgetErr.cause).toBe(rootCause);
      expect(budgetErr.code).toBe("INVALID_BUDGET_RULE");

      await store.insertRun(
        makeSampleRow({
          id: "real-fs-missing-1",
          htmlReportPath: "/tmp/devtools-definitely-missing-report-xyz.html",
        }),
      );

      // Exercise defaultSpawnOpenerEffect branch when spawnOpener dep is omitted
      const stubSpawner = Layer.succeed(
        ChildProcessSpawner.ChildProcessSpawner,
        ChildProcessSpawner.make(() =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "NotFound",
              module: "ChildProcess",
              method: "spawn",
              pathOrDescriptor: "xdg-open",
              description: "missing",
            }),
          ),
        ),
      );
      const openCode = await Effect.runPromise(
        runLighthouseOpenCommandEffect(
          "real-fs-missing-1",
          { env: { DISPLAY: ":0" } },
          {
            openStore: () => store,
            fileExists: () => true,
            isHeadless: () => false,
            error: () => {},
          },
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              stubSpawner,
              Layer.succeed(FileSystem.FileSystem, null as never),
            ),
          ),
        ),
      );
      expect(openCode).toBe(1);

      // Exercise fs.exists rejection fallback in checkReportExistsEffect
      const failingExistsFs = FileSystem.makeNoop({
        exists: () =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "exists",
              pathOrDescriptor: "/tmp/devtools-denied.html",
              description: "denied",
            }),
          ),
      });
      const existsErrs: string[] = [];
      const existsFailCode = await Effect.runPromise(
        runLighthouseOpenCommandEffect(
          "real-fs-missing-1",
          {},
          {
            openStore: () => store,
            error: (msg) => existsErrs.push(msg),
          },
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              stubSpawner,
              Layer.succeed(FileSystem.FileSystem, failingExistsFs),
            ),
          ),
        ),
      );
      expect(existsFailCode).toBe(1);
      expect(existsErrs.join("\n")).toContain("Report artifact file not found");
    });

    test("returns 1 without calling process.exit across audit, diff, and list commands", async () => {
      const exitSpy = spyOn(process, "exit").mockImplementation(
        (() => {}) as never,
      );
      const origError = console.error;
      console.error = () => {};

      try {
        expect(
          await runLighthouseAuditCommand(
            "https://example.com/",
            {},
            {
              runAudit: async () => {
                throw new Error("Audit error");
              },
              writeStderr: () => {},
            },
          ),
        ).toBe(1);

        expect(
          await runLighthouseListCommand(
            {},
            {
              openStore: () => {
                throw new Error("List DB error");
              },
            },
          ),
        ).toBe(1);

        expect(
          await runLighthouseDiffCommand(
            "id1",
            "id2",
            {},
            {
              openStore: () => {
                throw new Error("Diff DB error");
              },
              error: () => {},
            },
          ),
        ).toBe(1);
        expect(exitSpy).not.toHaveBeenCalled();
      } finally {
        console.error = origError;
        exitSpy.mockRestore();
      }
    });
  });
});
