import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  API_ERROR_CODES,
  ApiErrorResponseSchema,
  STRICT_DECODE_OPTIONS,
} from "@devtools/core";
import { createManagedDatabase, type ManagedDatabase } from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import type {
  LighthouseBatchExecutionResult,
  NewLighthouseRunRecord,
} from "@devtools/lighthouse/contracts";
import { EMPTY_LIGHTHOUSE_RUN_SUMMARY } from "@devtools/lighthouse/domain";
import {
  ActiveAuditJobResponseSchema,
  LighthouseDiffResponseSchema,
  LighthouseRunDetailSchema,
  ListLighthouseRunsResponseSchema,
  TriggerLighthouseAuditResponseSchema,
} from "@devtools/lighthouse/schemas";
import { createLighthouseStore } from "@devtools/lighthouse/wiring";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { createApp } from "../src/index";
import { executeApiRequest } from "./http-test-helper";

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeBatchResult(
  url: string,
  perfScore = 94,
): LighthouseBatchExecutionResult {
  const lcpElement = {
    selector: "main > h1",
    snippet: "<h1>Hero</h1>",
    nodeLabel: "Hero",
    path: "1,HTML,1,BODY,0,MAIN,0,H1",
    lhId: "page-0-H1",
    boundingRect: {
      top: 0,
      bottom: 50,
      left: 0,
      right: 300,
      width: 300,
      height: 50,
    },
  };
  return {
    validatedUrl: url,
    formFactor: "mobile",
    throttlingMethod: "simulate",
    totalRuns: 1,
    normalized: {
      requestedUrl: url,
      finalUrl: url,
      scores: {
        performanceScore: perfScore,
        accessibilityScore: 100,
        bestPracticesScore: 92,
        seoScore: 98,
      },
      metrics: {
        lcpMs: 1200,
        cls: 0.02,
        tbtMs: 30,
        fcpMs: 750,
        siMs: 1100,
        ttfbMs: 85,
      },
      summary: {
        lcpElement,
        lcpPhases: null,
        clsCulprits: [],
        insights: [
          {
            id: "render-blocking-resources",
            title: "Eliminate render-blocking resources",
            description: "Resources block first paint",
            score: 0.5,
            scoreDisplayMode: "numeric",
            displayValue: "150 ms",
            metricSavings: { LCP: 150 },
            replacesAudits: [],
          },
        ],
        failedAudits: [],
        runWarnings: [],
        runtimeError: null,
        medianMetadata: null,
      },
    },
    reportJson: JSON.stringify({ requestedUrl: url }),
    reportHtml: `<!doctype html><html><body><h1>Lighthouse Report for ${url}</h1></body></html>`,
    representativeRunIndex: 0,
    durationMs: 1450,
  };
}

const DEFAULT_SAMPLE_ROW: Omit<
  NewLighthouseRunRecord,
  "jsonReportPath" | "htmlReportPath"
> = {
  id: "11111111-1111-4111-8111-111111111111",
  url: "https://example.com/",
  finalUrl: "https://example.com/",
  formFactor: "mobile",
  throttlingMethod: "simulate",
  performanceScore: 85,
  accessibilityScore: 95,
  bestPracticesScore: 92,
  seoScore: 98,
  lcpMs: 1900,
  cls: 0.05,
  tbtMs: 120,
  fcpMs: 900,
  siMs: 1500,
  ttfbMs: 140,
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
  durationMs: 2500,
  createdAt: new Date("2026-11-10T10:00:00Z"),
};

function makeSampleRow(
  artifactsDir: string,
  overrides: Partial<NewLighthouseRunRecord> = {},
): NewLighthouseRunRecord {
  const id = overrides.id ?? DEFAULT_SAMPLE_ROW.id;
  return {
    ...DEFAULT_SAMPLE_ROW,
    jsonReportPath: join(artifactsDir, id, "report.json"),
    htmlReportPath: join(artifactsDir, id, "report.html"),
    ...overrides,
  };
}

describe("Lighthouse HTTP API Routes (/api/lighthouse)", () => {
  let managedDb: ManagedDatabase;
  let store: LighthouseStore;
  let artifactsDir: string;

  beforeEach(() => {
    artifactsDir = mkdtempSync(join(tmpdir(), "devtools-api-lh-"));
    managedDb = createManagedDatabase({ memory: true });
    store = createLighthouseStore({ db: managedDb.db, artifactsDir });
  });

  afterEach(async () => {
    await managedDb.dispose();
    rmSync(artifactsDir, { recursive: true, force: true });
  });

  describe("POST /api/lighthouse/audits & GET /api/lighthouse/audits/active", () => {
    it("returns 202 Accepted with AuditJob, reflects active job, and rejects concurrent triggers with 409 Conflict", async () => {
      const deferred = createDeferred<LighthouseBatchExecutionResult>();
      const app = createApp({
        store,
        artifactsDir,
        auditRunner: async () => deferred.promise,
      });

      // Initially inactive
      const inactiveRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits/active",
      );
      expect(inactiveRes.status).toBe(200);
      expect(
        Schema.decodeUnknownSync(
          ActiveAuditJobResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await inactiveRes.json()),
      ).toEqual({ active: false, job: null });

      // Trigger first audit
      const triggerRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: "http://localhost:3000",
            formFactor: "desktop",
            runs: 2,
            categories: ["performance", "seo"],
          }),
        },
      );
      expect(triggerRes.status).toBe(202);
      const triggerJson = Schema.decodeUnknownSync(
        TriggerLighthouseAuditResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await triggerRes.json());
      expect(triggerJson.job.status).toBe("running");
      expect(triggerJson.job.url).toBe("http://localhost:3000/");
      expect(triggerJson.job.formFactor).toBe("desktop");
      expect(triggerJson.job.runs).toBe(2);

      // Active lookup finds the running job
      const activeRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits/active",
      );
      expect(activeRes.status).toBe(200);
      const activeJson = Schema.decodeUnknownSync(
        ActiveAuditJobResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await activeRes.json());
      expect(activeJson.active).toBe(true);
      if (activeJson.active) {
        expect(activeJson.job.id).toBe(triggerJson.job.id);
      }

      // Concurrent trigger returns 409 Conflict with activeJobId
      const conflictRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com" }),
        },
      );
      expect(conflictRes.status).toBe(409);
      const conflictErr = Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await conflictRes.json());
      expect(conflictErr.error.code).toBe(API_ERROR_CODES.CONFLICT);
      expect(conflictErr.error.details).toEqual({
        activeJobId: triggerJson.job.id,
      });

      // Resolve job and wait for SSE terminal event before confirming active clears
      const streamRes = await executeApiRequest(
        app.httpEffect,
        `/api/lighthouse/audits/${triggerJson.job.id}/stream`,
      );
      deferred.resolve(makeBatchResult("http://localhost:3000/"));
      await streamRes.text();

      const afterDoneActive = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits/active",
      );
      expect(
        Schema.decodeUnknownSync(
          ActiveAuditJobResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await afterDoneActive.json()),
      ).toEqual({ active: false, job: null });
    });

    it("returns 400 on malformed JSON and 422 on invalid target URL or Effect Schema validation failure", async () => {
      const app = createApp({
        store,
        artifactsDir,
        auditRunner: async () => makeBatchResult("https://example.com/"),
      });

      const malformedRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{not-json",
        },
      );
      expect(malformedRes.status).toBe(400);
      expect(
        Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await malformedRes.json()).error.code,
      ).toBe(API_ERROR_CODES.BAD_REQUEST);

      const badUrlRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "ftp://example.com/file" }),
        },
      );
      expect(badUrlRes.status).toBe(422);
      const badUrlErr = Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await badUrlRes.json());
      expect(badUrlErr.error.code).toBe(API_ERROR_CODES.VALIDATION_ERROR);
      expect(badUrlErr.error.details).toEqual({
        formErrors: [],
        fieldErrors: {
          url: [
            'Unsupported URL protocol "ftp:": only http: and https: are supported',
          ],
        },
      });

      const badRunsRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com", runs: 0 }),
        },
      );
      expect(badRunsRes.status).toBe(422);
      const badRunsErr = Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await badRunsRes.json());
      expect(badRunsErr.error.code).toBe(API_ERROR_CODES.VALIDATION_ERROR);
      expect(badRunsErr.error.details).toMatchObject({
        formErrors: [],
        fieldErrors: {
          runs: expect.any(Array) as unknown,
        },
      });

      const nonJsonRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: "url=https://example.com",
        },
      );
      expect(nonJsonRes.status).toBe(415);
      expect(
        Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await nonJsonRes.json()).error.code,
      ).toBe(API_ERROR_CODES.UNSUPPORTED_MEDIA_TYPE);

      const charsetRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({ url: "https://example.com" }),
        },
      );
      expect(charsetRes.status).toBe(202);
      await new Promise((r) => setTimeout(r, 10));
    });
  });

  describe("GET /api/lighthouse/runs & GET /api/lighthouse/runs/:id", () => {
    it("paginates and filters runs with total count while omitting summaryJson and disk paths", async () => {
      const run1Dir = join(
        artifactsDir,
        "aaaaaaaa-1111-4111-8111-111111111111",
      );
      mkdirSync(run1Dir, { recursive: true });
      const run1Html = join(run1Dir, "report.html");
      writeFileSync(run1Html, "<html><body>Run 1</body></html>");

      await store.insertRun(
        makeSampleRow(artifactsDir, {
          id: "aaaaaaaa-1111-4111-8111-111111111111",
          url: "https://docs.example.com/intro",
          formFactor: "desktop",
          throttlingMethod: "devtools",
          htmlReportPath: run1Html,
          createdAt: new Date("2026-11-10T12:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow(artifactsDir, {
          id: "bbbbbbbb-2222-4222-8222-222222222222",
          url: "https://example.com/",
          formFactor: "mobile",
          throttlingMethod: "simulate",
          createdAt: new Date("2026-11-10T11:00:00Z"),
        }),
      );
      await store.insertRun(
        makeSampleRow(artifactsDir, {
          id: "cccccccc-3333-4333-8333-333333333333",
          url: "https://other.dev/",
          formFactor: "mobile",
          throttlingMethod: "provided",
          createdAt: new Date("2026-11-10T10:00:00Z"),
        }),
      );

      const app = createApp({ store, artifactsDir });

      const allRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs?limit=2&offset=0",
      );
      expect(allRes.status).toBe(200);
      const allRaw: unknown = await allRes.json();
      const allData = Schema.decodeUnknownSync(
        ListLighthouseRunsResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(allRaw);
      expect(allData.total).toBe(3);
      expect(allData.limit).toBe(2);
      expect(allData.offset).toBe(0);
      expect(allData.runs.map((r) => r.id)).toEqual([
        "aaaaaaaa-1111-4111-8111-111111111111",
        "bbbbbbbb-2222-4222-8222-222222222222",
      ]);
      expect(allData.runs[0]?.hasHtmlReport).toBe(true);
      expect(allData.runs[1]?.hasHtmlReport).toBe(false);

      const searchRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs?search=EXAMPLE.COM&formFactor=desktop",
      );
      expect(searchRes.status).toBe(200);
      const searchData = Schema.decodeUnknownSync(
        ListLighthouseRunsResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await searchRes.json());
      expect(searchData.total).toBe(1);
      expect(searchData.runs[0]?.id).toBe(
        "aaaaaaaa-1111-4111-8111-111111111111",
      );

      const exactUrlRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs?url=https%3A%2F%2Fother.dev%2F",
      );
      expect(exactUrlRes.status).toBe(200);
      const exactData = Schema.decodeUnknownSync(
        ListLighthouseRunsResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await exactUrlRes.json());
      expect(exactData.total).toBe(1);
      expect(exactData.runs[0]?.id).toBe(
        "cccccccc-3333-4333-8333-333333333333",
      );

      const invalidQueryRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs?limit=999",
      );
      expect(invalidQueryRes.status).toBe(422);
      const invalidQueryErr = Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await invalidQueryRes.json());
      expect(invalidQueryErr.error.code).toBe(API_ERROR_CODES.VALIDATION_ERROR);
      expect(invalidQueryErr.error.details).toMatchObject({
        formErrors: [],
        fieldErrors: {
          limit: expect.any(Array) as unknown,
        },
      });

      const throttlingRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs?throttlingMethod=provided",
      );
      expect(throttlingRes.status).toBe(200);
      const throttlingData = Schema.decodeUnknownSync(
        ListLighthouseRunsResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await throttlingRes.json());
      expect(throttlingData.total).toBe(1);
      expect(throttlingData.runs.map((r) => r.id)).toEqual([
        "cccccccc-3333-4333-8333-333333333333",
      ]);

      // Repeated query keys normalize to the first occurrence (matching Hono c.req.query()).
      const repeatedRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs?limit=2&limit=1&offset=0&offset=1",
      );
      expect(repeatedRes.status).toBe(200);
      const repeatedData = Schema.decodeUnknownSync(
        ListLighthouseRunsResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await repeatedRes.json());
      expect(repeatedData.total).toBe(3);
      expect(repeatedData.limit).toBe(2);
      expect(repeatedData.offset).toBe(0);
      expect(repeatedData.runs.map((r) => r.id)).toEqual([
        "aaaaaaaa-1111-4111-8111-111111111111",
        "bbbbbbbb-2222-4222-8222-222222222222",
      ]);

      const invalidThrottlingRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs?throttlingMethod=invalid",
      );
      expect(invalidThrottlingRes.status).toBe(422);
      expect(
        Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await invalidThrottlingRes.json()).error.code,
      ).toBe(API_ERROR_CODES.VALIDATION_ERROR);
    });

    it("resolves single run detail by full UUID or unique prefix, returning 404/409 on missing/ambiguous IDs", async () => {
      await store.insertRun(
        makeSampleRow(artifactsDir, {
          id: "abcdef11-1111-4111-8111-111111111111",
        }),
      );
      await store.insertRun(
        makeSampleRow(artifactsDir, {
          id: "abcdef22-2222-4222-8222-222222222222",
        }),
      );

      const app = createApp({ store, artifactsDir });

      const byPrefix = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs/abcdef11",
      );
      expect(byPrefix.status).toBe(200);
      const detail = Schema.decodeUnknownSync(
        LighthouseRunDetailSchema,
        STRICT_DECODE_OPTIONS,
      )(await byPrefix.json());
      expect(detail.id).toBe("abcdef11-1111-4111-8111-111111111111");
      expect(detail.summary.insights).toEqual([]);

      const missing = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs/999999",
      );
      expect(missing.status).toBe(404);
      expect(
        Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await missing.json()).error.code,
      ).toBe(API_ERROR_CODES.NOT_FOUND);

      const ambiguous = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs/abcdef",
      );
      expect(ambiguous.status).toBe(409);
      expect(
        Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await ambiguous.json()).error.code,
      ).toBe(API_ERROR_CODES.CONFLICT);

      const uninitializedDb = createManagedDatabase({
        memory: true,
        autoInit: false,
      });
      try {
        const uninitializedStore = createLighthouseStore({
          db: uninitializedDb.db,
          artifactsDir,
        });
        const brokenApp = createApp({
          store: uninitializedStore,
          artifactsDir,
        });
        const internalErrRes = await executeApiRequest(
          brokenApp.httpEffect,
          "/api/lighthouse/runs/abcdef11",
        );
        expect(internalErrRes.status).toBe(500);
        expect(
          Schema.decodeUnknownSync(
            ApiErrorResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await internalErrRes.json()).error.code,
        ).toBe(API_ERROR_CODES.INTERNAL_ERROR);
      } finally {
        await uninitializedDb.dispose();
      }
    });
  });

  describe("GET /api/lighthouse/runs/:id/report", () => {
    it("serves report.html inline with CSP sandbox opaque-origin isolation and nosniff headers", async () => {
      const id = "dddddddd-4444-4444-8444-444444444444";
      const runDir = join(artifactsDir, id);
      mkdirSync(runDir, { recursive: true });
      const reportPath = join(runDir, "report.html");
      writeFileSync(
        reportPath,
        "<!doctype html><html><body><script>window.__LIGHTHOUSE_JSON__={};</script></body></html>",
      );

      await store.insertRun(
        makeSampleRow(artifactsDir, { id, htmlReportPath: reportPath }),
      );

      const app = createApp({ store, artifactsDir });
      const res = await executeApiRequest(
        app.httpEffect,
        `/api/lighthouse/runs/${id}/report`,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-security-policy")).toBe(
        "sandbox allow-scripts allow-popups allow-downloads; frame-ancestors 'self'",
      );
      expect(await res.text()).toContain("__LIGHTHOUSE_JSON__");

      // Sandboxed report.html runs in opaque null origin; API rejects Origin: null, cross-site, and evil Host
      const opaqueOriginRes = await executeApiRequest(
        app.httpEffect,
        `/api/lighthouse/runs/${id}/report`,
        { headers: { Origin: "null" } },
      );
      expect(opaqueOriginRes.status).toBe(403);

      const crossSiteReportRes = await executeApiRequest(
        app.httpEffect,
        `/api/lighthouse/runs/${id}/report`,
        { headers: { "Sec-Fetch-Site": "CROSS-SITE" } },
      );
      expect(crossSiteReportRes.status).toBe(403);

      const evilHostStreamRes = await executeApiRequest(
        app.httpEffect,
        `/api/lighthouse/audits/some-job/stream`,
        { headers: { Host: "evil.example.com" } },
      );
      expect(evilHostStreamRes.status).toBe(403);
    });

    it("returns 404 when report file is missing or escapes artifactsDir", async () => {
      const outsideDir = mkdtempSync(
        join(tmpdir(), "devtools-outside-report-"),
      );
      const outsideFile = join(outsideDir, "secret.html");
      writeFileSync(outsideFile, "<html>secret</html>");

      const symlinkRunDir = join(artifactsDir, "symlink-run");
      mkdirSync(symlinkRunDir, { recursive: true });
      const symlinkFile = join(symlinkRunDir, "report.html");
      symlinkSync(outsideFile, symlinkFile);

      try {
        await store.insertRun(
          makeSampleRow(artifactsDir, {
            id: "eeeeeeee-5555-4555-8555-555555555555",
            htmlReportPath: join(artifactsDir, "missing", "report.html"),
          }),
        );
        await store.insertRun(
          makeSampleRow(artifactsDir, {
            id: "ffffffff-6666-4666-8666-666666666666",
            htmlReportPath: symlinkFile,
          }),
        );

        const app = createApp({ store, artifactsDir });

        const missingFileRes = await executeApiRequest(
          app.httpEffect,
          "/api/lighthouse/runs/eeeeeeee-5555-4555-8555-555555555555/report",
        );
        expect(missingFileRes.status).toBe(404);
        expect(
          Schema.decodeUnknownSync(
            ApiErrorResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await missingFileRes.json()).error.code,
        ).toBe(API_ERROR_CODES.NOT_FOUND);

        const escapedRes = await executeApiRequest(
          app.httpEffect,
          "/api/lighthouse/runs/ffffffff-6666-4666-8666-666666666666/report",
        );
        expect(escapedRes.status).toBe(404);
        expect(
          Schema.decodeUnknownSync(
            ApiErrorResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await escapedRes.json()).error.code,
        ).toBe(API_ERROR_CODES.NOT_FOUND);

        const unknownRunRes = await executeApiRequest(
          app.httpEffect,
          "/api/lighthouse/runs/999999/report",
        );
        expect(unknownRunRes.status).toBe(404);
        expect(
          Schema.decodeUnknownSync(
            ApiErrorResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await unknownRunRes.json()).error.code,
        ).toBe(API_ERROR_CODES.NOT_FOUND);

        // Simulate TOCTOU where report disappears between resolveReportHtmlPath and readFileString
        const missingToctouPath = join(outsideDir, "disappeared.html");
        const toctouId = "12121212-1212-4121-8121-121212121212";
        const toctouRun = await store.insertRun(
          makeSampleRow(artifactsDir, {
            id: toctouId,
            htmlReportPath: missingToctouPath,
          }),
        );
        const toctouStore = {
          ...store,
          resolveReportHtmlPath: async () => ({
            run: toctouRun,
            safePath: missingToctouPath,
          }),
        };
        const toctouApp = createApp({ store: toctouStore, artifactsDir });
        const toctouRes = await executeApiRequest(
          toctouApp.httpEffect,
          `/api/lighthouse/runs/${toctouId}/report`,
        );
        expect(toctouRes.status).toBe(404);
        const toctouErr = Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await toctouRes.json());
        expect(toctouErr.error.code).toBe(API_ERROR_CODES.NOT_FOUND);
        expect(toctouErr.error.message).toBe(
          `HTML report artifact not found for run "${toctouId}"`,
        );
        expect(toctouErr.error.message).not.toContain(outsideDir);
        await toctouApp.shutdown();
      } finally {
        rmSync(outsideDir, { recursive: true, force: true });
      }
    });
  });

  describe("GET /api/lighthouse/diff", () => {
    it("returns baseline, comparison, and shared score/CWV/insight deltas", async () => {
      await store.insertRun(
        makeSampleRow(artifactsDir, {
          id: "11111111-aaaa-4111-8111-111111111111",
          performanceScore: 70,
          lcpMs: 2500,
          summaryJson: {
            lcpElement: null,
            lcpPhases: null,
            clsCulprits: [],
            insights: [
              {
                id: "unused-js",
                title: "Reduce unused JS",
                description: "desc",
                score: 0.3,
                scoreDisplayMode: "numeric",
                displayValue: null,
                metricSavings: { LCP: 400 },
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
        makeSampleRow(artifactsDir, {
          id: "22222222-bbbb-4222-8222-222222222222",
          performanceScore: 95,
          lcpMs: 1200,
        }),
      );

      const app = createApp({ store, artifactsDir });
      const res = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/diff?baseline=11111111&comparison=22222222",
      );
      expect(res.status).toBe(200);
      const parsed = Schema.decodeUnknownSync(
        LighthouseDiffResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await res.json());
      expect(parsed.deltas.scores.performanceScore).toBe(25);
      expect(parsed.deltas.metrics.lcpMs).toBe(-1300);
      expect(parsed.deltas.insights.resolved).toEqual([
        { id: "unused-js", title: "Reduce unused JS" },
      ]);

      // Repeated diff query keys normalize to the first occurrence (matching Hono c.req.query()).
      const repeatedDiffRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/diff?baseline=11111111&baseline=22222222&comparison=22222222&comparison=11111111",
      );
      expect(repeatedDiffRes.status).toBe(200);
      const repeatedDiff = Schema.decodeUnknownSync(
        LighthouseDiffResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await repeatedDiffRes.json());
      expect(repeatedDiff.deltas.scores.performanceScore).toBe(25);
      expect(repeatedDiff.deltas.metrics.lcpMs).toBe(-1300);
    });

    it("handles malformed and raw-corrupt summary_json across /runs, /runs/:id, and /diff in both directions", async () => {
      const dbPath = join(artifactsDir, "corrupt-summary.db");
      const corruptDb = createManagedDatabase({ path: dbPath });
      try {
        const corruptStore = createLighthouseStore({
          db: corruptDb.db,
          artifactsDir,
        });

        const validId = "33333333-cccc-4333-8333-333333333333";
        const malformedId = "44444444-dddd-4444-8444-444444444444";
        const rawCorruptId = "55555555-eeee-4555-8555-555555555555";

        const validSummary = {
          lcpElement: null,
          lcpPhases: null,
          clsCulprits: [
            {
              element: {
                selector: "header > div.banner",
                snippet: '<div class="banner"></div>',
                nodeLabel: "Banner",
                path: null,
                lhId: null,
                boundingRect: {
                  top: 0,
                  bottom: 50,
                  left: 0,
                  right: 300,
                  width: 300,
                  height: 50,
                },
              },
              score: 0.16,
              causes: [],
            },
          ],
          insights: [
            {
              id: "render-blocking-insight",
              title: "Render blocking requests",
              description: "Requests block initial render.",
              score: 0.3,
              scoreDisplayMode: "numeric",
              displayValue: "Est savings: 420 ms",
              metricSavings: { LCP: 420 },
              replacesAudits: [],
            },
          ],
          failedAudits: [],
          runWarnings: [],
          runtimeError: null,
          medianMetadata: null,
        };

        await corruptStore.insertRun(
          makeSampleRow(artifactsDir, {
            id: validId,
            performanceScore: 72,
            lcpMs: 2500,
            summaryJson: validSummary,
          }),
        );
        await corruptStore.insertRun(
          makeSampleRow(artifactsDir, {
            id: malformedId,
            performanceScore: 80,
            lcpMs: 2000,
            summaryJson: {
              unexpected: true,
            } as unknown as NewLighthouseRunRecord["summaryJson"],
          }),
        );

        const rawDb = new Database(dbPath);
        try {
          rawDb
            .query(
              `INSERT INTO lighthouse_runs (
              id, url, final_url, form_factor, throttling_method,
              performance_score, accessibility_score, best_practices_score, seo_score,
              lcp_ms, cls, tbt_ms, fcp_ms, si_ms, ttfb_ms,
              summary_json, json_report_path, html_report_path, duration_ms, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              rawCorruptId,
              "https://example.com/",
              "https://example.com/",
              "mobile",
              "simulate",
              88,
              95,
              92,
              98,
              1800,
              0.03,
              90,
              1000,
              1500,
              120,
              "{not-valid-json",
              join(artifactsDir, rawCorruptId, "report.json"),
              join(artifactsDir, rawCorruptId, "report.html"),
              3500,
              Date.now(),
            );
        } finally {
          rawDb.close();
        }

        const app = createApp({ store: corruptStore, artifactsDir });

        const listRes = await executeApiRequest(
          app.httpEffect,
          "/api/lighthouse/runs",
        );
        expect(listRes.status).toBe(200);
        const listPayload = Schema.decodeUnknownSync(
          ListLighthouseRunsResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await listRes.json());
        expect(listPayload.total).toBe(3);

        const rawDetailRes = await executeApiRequest(
          app.httpEffect,
          `/api/lighthouse/runs/${rawCorruptId}`,
        );
        expect(rawDetailRes.status).toBe(200);
        const rawDetail = Schema.decodeUnknownSync(
          LighthouseRunDetailSchema,
          STRICT_DECODE_OPTIONS,
        )(await rawDetailRes.json());
        expect(rawDetail.summary).toEqual(EMPTY_LIGHTHOUSE_RUN_SUMMARY);

        const malformedDetailRes = await executeApiRequest(
          app.httpEffect,
          `/api/lighthouse/runs/${malformedId}`,
        );
        expect(malformedDetailRes.status).toBe(200);
        const malformedDetail = Schema.decodeUnknownSync(
          LighthouseRunDetailSchema,
          STRICT_DECODE_OPTIONS,
        )(await malformedDetailRes.json());
        expect(malformedDetail.summary).toEqual(EMPTY_LIGHTHOUSE_RUN_SUMMARY);

        const validToRawRes = await executeApiRequest(
          app.httpEffect,
          `/api/lighthouse/diff?baseline=${validId}&comparison=${rawCorruptId}`,
        );
        expect(validToRawRes.status).toBe(200);
        const validToRaw = Schema.decodeUnknownSync(
          LighthouseDiffResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await validToRawRes.json());
        expect(validToRaw.baseline.summary).toEqual(validSummary);
        expect(validToRaw.comparison.summary).toEqual(
          EMPTY_LIGHTHOUSE_RUN_SUMMARY,
        );
        expect(validToRaw.deltas.scores.performanceScore).toBe(16);
        expect(validToRaw.deltas.metrics.lcpMs).toBe(-700);
        expect(validToRaw.deltas.insights).toEqual({
          resolved: [],
          regressed: [],
          clsCulpritDelta: null,
        });

        const rawToValidRes = await executeApiRequest(
          app.httpEffect,
          `/api/lighthouse/diff?baseline=${rawCorruptId}&comparison=${validId}`,
        );
        expect(rawToValidRes.status).toBe(200);
        const rawToValid = Schema.decodeUnknownSync(
          LighthouseDiffResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await rawToValidRes.json());
        expect(rawToValid.baseline.summary).toEqual(
          EMPTY_LIGHTHOUSE_RUN_SUMMARY,
        );
        expect(rawToValid.comparison.summary).toEqual(validSummary);
        expect(rawToValid.deltas.insights).toEqual({
          resolved: [],
          regressed: [],
          clsCulpritDelta: null,
        });
      } finally {
        await corruptDb.dispose();
      }
    });

    it("returns 422 when query params are missing, 404 when not found, and 409 on ambiguous prefix", async () => {
      await store.insertRun(
        makeSampleRow(artifactsDir, {
          id: "abcdef11-0000-4000-8000-000000000000",
        }),
      );
      await store.insertRun(
        makeSampleRow(artifactsDir, {
          id: "abcdef22-0000-4000-8000-000000000000",
        }),
      );

      const app = createApp({ store, artifactsDir });

      const missingParams = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/diff?baseline=abcdef11",
      );
      expect(missingParams.status).toBe(422);
      const missingParamsErr = Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await missingParams.json());
      expect(missingParamsErr.error.code).toBe(
        API_ERROR_CODES.VALIDATION_ERROR,
      );
      expect(missingParamsErr.error.details).toMatchObject({
        formErrors: [],
        fieldErrors: {
          comparison: expect.any(Array) as unknown,
        },
      });

      const notFound = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/diff?baseline=abcdef11&comparison=999999",
      );
      expect(notFound.status).toBe(404);

      const ambiguous = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/diff?baseline=abcdef&comparison=abcdef11",
      );
      expect(ambiguous.status).toBe(409);
    });

    it("rejects POST /api/lighthouse/audits with 503 after app.shutdown()", async () => {
      const app = createApp({ store, artifactsDir });
      const [healthRes, runsRes] = await Promise.all([
        executeApiRequest(app.httpEffect, "/api/health"),
        executeApiRequest(app.httpEffect, "/api/lighthouse/runs"),
      ]);
      expect(healthRes.status).toBe(200);
      expect(runsRes.status).toBe(200);
      await app.shutdown();

      const rejectedDuringShutdown = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com/" }),
        },
      );
      expect(rejectedDuringShutdown.status).toBe(503);
      expect(
        Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await rejectedDuringShutdown.json()).error.code,
      ).toBe(API_ERROR_CODES.SERVICE_UNAVAILABLE);
    });

    it("rejects POST /api/lighthouse/audits with 503 via teardown AbortSignal and mid-body shutdown race, and keeps GETs free of artifacts mkdirSync", async () => {
      const scope = await Effect.runPromise(Scope.make("sequential"));
      const abortController = new AbortController();
      let closePromise: Promise<void> | undefined;
      const closeScope = (reason?: unknown): Promise<void> => {
        if (!abortController.signal.aborted) {
          abortController.abort(reason ?? new Error("Shutdown requested"));
        }
        closePromise ??= Effect.runPromise(Scope.close(scope, Exit.void));
        return closePromise;
      };
      const missingArtifacts = join(artifactsDir, "never-created-dir");
      const readDb = createManagedDatabase({ memory: true });
      const readApp = createApp({
        db: readDb.db,
        artifactsDir: missingArtifacts,
      });
      const readRunsRes = await executeApiRequest(
        readApp.httpEffect,
        "/api/lighthouse/runs",
      );
      expect(readRunsRes.status).toBe(200);
      expect(existsSync(missingArtifacts)).toBe(false);
      await readApp.shutdown();
      await readDb.dispose();

      let releaseStep!: () => void;
      const stepGate = new Promise<void>((res) => {
        releaseStep = res;
      });
      await Effect.runPromise(
        Scope.addFinalizer(
          scope,
          Effect.promise(() => stepGate),
        ),
      );
      const appWithSignal = createApp({
        store,
        signal: abortController.signal,
      });

      const shutdownPromise = closeScope("SIGTERM");
      const duringSignalRes = await executeApiRequest(
        appWithSignal.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com/" }),
        },
      );
      expect(duringSignalRes.status).toBe(503);
      releaseStep();
      await shutdownPromise;

      const bodyApp = createApp({ store });
      let enqueueBody!: (chunk: Uint8Array) => void;
      let closeBody!: () => void;
      const slowBody = new ReadableStream<Uint8Array>({
        start(controller) {
          enqueueBody = (c) => {
            controller.enqueue(c);
          };
          closeBody = () => {
            controller.close();
          };
        },
      });
      const pendingPost = executeApiRequest(
        bodyApp.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: slowBody,
        },
      );
      await Bun.sleep(10);
      const bodyShutdownPromise = bodyApp.shutdown();
      enqueueBody(
        new TextEncoder().encode(
          JSON.stringify({ url: "https://example.com/" }),
        ),
      );
      closeBody();
      const [bodyRaceRes] = await Promise.all([
        pendingPost,
        bodyShutdownPromise,
      ]);
      expect(bodyRaceRes.status).toBe(503);
      expect(
        Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await bodyRaceRes.json()).error.code,
      ).toBe(API_ERROR_CODES.SERVICE_UNAVAILABLE);
    });
  });

  describe("Concurrent Dual-App Instance Isolation", () => {
    it("isolates active jobs, stores, and independent shutdown lifecycles across dual createApp instances", async () => {
      const dirA = mkdtempSync(join(tmpdir(), "devtools-api-dual-a-"));
      const dirB = mkdtempSync(join(tmpdir(), "devtools-api-dual-b-"));
      const dbA = createManagedDatabase({ memory: true });
      const dbB = createManagedDatabase({ memory: true });
      const storeA = createLighthouseStore({ db: dbA.db, artifactsDir: dirA });
      const storeB = createLighthouseStore({ db: dbB.db, artifactsDir: dirB });

      try {
        await storeA.insertRun(
          makeSampleRow(dirA, {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            url: "https://a.example/",
            finalUrl: "https://a.example/",
          }),
        );

        const deferredA = createDeferred<LighthouseBatchExecutionResult>();
        const appA = createApp({
          store: storeA,
          artifactsDir: dirA,
          auditRunner: async () => deferredA.promise,
        });
        const appB = createApp({
          store: storeB,
          artifactsDir: dirB,
          auditRunner: async () => makeBatchResult("https://b.example/", 88),
        });

        const triggerARes = await executeApiRequest(
          appA.httpEffect,
          "/api/lighthouse/audits",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: "https://a.example/" }),
          },
        );
        expect(triggerARes.status).toBe(202);

        const activeARes = await executeApiRequest(
          appA.httpEffect,
          "/api/lighthouse/audits/active",
        );
        const activeBRes = await executeApiRequest(
          appB.httpEffect,
          "/api/lighthouse/audits/active",
        );
        expect(
          Schema.decodeUnknownSync(
            ActiveAuditJobResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await activeARes.json()).active,
        ).toBe(true);
        expect(
          Schema.decodeUnknownSync(
            ActiveAuditJobResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await activeBRes.json()).active,
        ).toBe(false);

        const listARes = await executeApiRequest(
          appA.httpEffect,
          "/api/lighthouse/runs",
        );
        const listBRes = await executeApiRequest(
          appB.httpEffect,
          "/api/lighthouse/runs",
        );
        expect(
          Schema.decodeUnknownSync(
            ListLighthouseRunsResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await listARes.json()).runs,
        ).toHaveLength(1);
        expect(
          Schema.decodeUnknownSync(
            ListLighthouseRunsResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await listBRes.json()).runs,
        ).toHaveLength(0);

        // Shutting down appB must not affect appA
        await appB.shutdown();
        const postBRes = await executeApiRequest(
          appB.httpEffect,
          "/api/lighthouse/audits",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: "https://b.example/" }),
          },
        );
        expect(postBRes.status).toBe(503);

        const stillActiveARes = await executeApiRequest(
          appA.httpEffect,
          "/api/lighthouse/audits/active",
        );
        expect(stillActiveARes.status).toBe(200);
        expect(
          Schema.decodeUnknownSync(
            ActiveAuditJobResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await stillActiveARes.json()).active,
        ).toBe(true);

        deferredA.resolve(makeBatchResult("https://a.example/", 97));
        const deadline = Date.now() + 5_000;
        let isStillActive = true;
        while (Date.now() < deadline) {
          const pollRes = await executeApiRequest(
            appA.httpEffect,
            "/api/lighthouse/audits/active",
          );
          const pollBody = Schema.decodeUnknownSync(
            ActiveAuditJobResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await pollRes.json());
          if (!pollBody.active) {
            isStillActive = false;
            break;
          }
          await new Promise((r) => setTimeout(r, 10));
        }
        expect(isStillActive).toBe(false);

        const listAAfterRes = await executeApiRequest(
          appA.httpEffect,
          "/api/lighthouse/runs",
        );
        expect(
          Schema.decodeUnknownSync(
            ListLighthouseRunsResponseSchema,
            STRICT_DECODE_OPTIONS,
          )(await listAAfterRes.json()).runs,
        ).toHaveLength(2);
        expect(await storeB.listRuns()).toHaveLength(0);

        await appA.shutdown();
      } finally {
        await dbA.dispose();
        await dbB.dispose();
        rmSync(dirA, { recursive: true, force: true });
        rmSync(dirB, { recursive: true, force: true });
      }
    });
  });
});
