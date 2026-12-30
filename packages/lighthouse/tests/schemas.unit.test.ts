import { describe, expect, it } from "bun:test";

import { STRICT_DECODE_OPTIONS } from "@devtools/core";
import * as Schema from "effect/Schema";

import {
  ActiveAuditJobResponseSchema,
  AuditJobSchema,
  AuditSseCompleteEventSchema,
  AuditSseErrorEventSchema,
  AuditSseProgressEventSchema,
  AuditTargetUrlSchema,
  DEFAULT_LIGHTHOUSE_CATEGORIES,
  LighthouseDiffQuerySchema,
  LighthouseDiffResponseSchema,
  LighthouseRunDetailSchema,
  ListLighthouseRunsQuerySchema,
  ListLighthouseRunsResponseSchema,
  TriggerLighthouseAuditRequestSchema,
  TriggerLighthouseAuditResponseSchema,
  normalizeLighthouseAuditRequest,
} from "../src/contracts/schemas";

const decode = <T>(schema: Schema.Decoder<T>) =>
  Schema.decodeUnknownSync(schema, STRICT_DECODE_OPTIONS);

const decodeTargetUrl = decode(AuditTargetUrlSchema);
const decodeTriggerRequest = decode(TriggerLighthouseAuditRequestSchema);
const decodeListRunsQuery = decode(ListLighthouseRunsQuerySchema);
const decodeListRunsResponse = decode(ListLighthouseRunsResponseSchema);
const decodeRunDetail = decode(LighthouseRunDetailSchema);
const decodeDiffQuery = decode(LighthouseDiffQuerySchema);
const decodeDiffResponse = decode(LighthouseDiffResponseSchema);
const decodeProgressEvent = decode(AuditSseProgressEventSchema);
const decodeAuditJob = decode(AuditJobSchema);
const decodeTriggerResponse = decode(TriggerLighthouseAuditResponseSchema);
const decodeActiveJobResponse = decode(ActiveAuditJobResponseSchema);
const decodeCompleteEvent = decode(AuditSseCompleteEventSchema);
const decodeErrorEvent = decode(AuditSseErrorEventSchema);

const sampleSummary = {
  lcpElement: null,
  lcpPhases: null,
  clsCulprits: [],
  insights: [],
  failedAudits: [],
  runWarnings: [],
  runtimeError: null,
  medianMetadata: null,
};

const sampleRunItem = {
  id: "11111111-1111-4111-8111-111111111111",
  url: "https://example.com/",
  finalUrl: "https://example.com/",
  formFactor: "mobile" as const,
  throttlingMethod: "simulate" as const,
  performanceScore: 95,
  accessibilityScore: 100,
  bestPracticesScore: 92,
  seoScore: 98,
  lcpMs: 1200,
  cls: 0.01,
  tbtMs: 25,
  fcpMs: 750,
  siMs: 1100,
  ttfbMs: 80,
  durationMs: 3200,
  createdAt: "2026-11-10T20:00:00.000Z",
  hasHtmlReport: true,
};

const sampleRunDetail = {
  ...sampleRunItem,
  summary: sampleSummary,
};

describe("@devtools/lighthouse/schemas", () => {
  describe("AuditTargetUrlSchema & TriggerLighthouseAuditRequestSchema", () => {
    it("accepts http:// and https:// URLs including localhost and normalizes via URL parser", () => {
      expect(decodeTargetUrl("http://localhost:3000")).toBe(
        "http://localhost:3000/",
      );
      expect(decodeTargetUrl("  https://example.com/path  ")).toBe(
        "https://example.com/path",
      );
    });

    it("rejects empty strings, whitespace-only strings, malformed URLs, and non-HTTP(S) schemes", () => {
      expect(() => decodeTargetUrl("")).toThrow(/required/i);
      expect(() => decodeTargetUrl("   ")).toThrow(/required/i);
      expect(() => decodeTargetUrl("not-a-url")).toThrow(/Invalid target URL/i);
      expect(() => decodeTargetUrl("ftp://example.com")).toThrow(
        /only http: and https:/i,
      );
      expect(() => decodeTargetUrl("file:///etc/passwd")).toThrow(
        /only http: and https:/i,
      );
    });

    it("validates trigger payload and applies canonical defaults via normalizeLighthouseAuditRequest", () => {
      const parsed = decodeTriggerRequest({
        url: "https://example.com",
      });
      expect(normalizeLighthouseAuditRequest(parsed)).toEqual({
        url: "https://example.com/",
        formFactor: "mobile",
        throttlingMethod: "simulate",
        runs: 1,
        categories: [...DEFAULT_LIGHTHOUSE_CATEGORIES],
      });

      const minLower = decodeTriggerRequest({
        url: "https://example.com",
        runs: 1,
        categories: ["performance"],
      });
      expect(normalizeLighthouseAuditRequest(minLower)).toEqual({
        url: "https://example.com/",
        formFactor: "mobile",
        throttlingMethod: "simulate",
        runs: 1,
        categories: ["performance"],
      });

      const custom = decodeTriggerRequest({
        url: "http://127.0.0.1:4000/app",
        formFactor: "desktop",
        throttlingMethod: "provided",
        runs: 3,
        categories: ["performance", "seo"],
      });
      expect(normalizeLighthouseAuditRequest(custom)).toEqual({
        url: "http://127.0.0.1:4000/app",
        formFactor: "desktop",
        throttlingMethod: "provided",
        runs: 3,
        categories: ["performance", "seo"],
      });
    });

    it("rejects unknown fields, invalid runs, explicit undefined, empty categories, and unsupported categories", () => {
      expect(() =>
        decodeTriggerRequest({
          url: "https://example.com",
          runs: 0,
        }),
      ).toThrow();
      expect(() =>
        decodeTriggerRequest({
          url: "https://example.com",
          runs: 1.5,
        }),
      ).toThrow();
      expect(() =>
        decodeTriggerRequest({
          url: "https://example.com",
          runs: undefined,
        }),
      ).toThrow();
      expect(() =>
        decodeTriggerRequest({
          url: "https://example.com",
          categories: [],
        }),
      ).toThrow(/Select at least one audit category/);
      expect(() =>
        decodeTriggerRequest({
          url: "https://example.com",
          categories: ["unknown-category"],
        }),
      ).toThrow();
      expect(() =>
        decodeTriggerRequest({
          url: "https://example.com",
          extraField: true,
        }),
      ).toThrow();
    });
  });

  describe("ListLighthouseRunsQuerySchema & ListLighthouseRunsResponseSchema", () => {
    it("parses valid query filters and integer limit/offset bounds", () => {
      expect(decodeListRunsQuery({})).toEqual({});
      expect(
        decodeListRunsQuery({
          url: "https://example.com/",
          search: "example",
          formFactor: "desktop",
          throttlingMethod: "devtools",
          limit: " 25 ",
          offset: "10",
        }),
      ).toEqual({
        url: "https://example.com/",
        search: "example",
        formFactor: "desktop",
        throttlingMethod: "devtools",
        limit: 25,
        offset: 10,
      });
      expect(decodeListRunsQuery({ limit: 1, offset: 1 })).toEqual({
        limit: 1,
        offset: 1,
      });
      expect(decodeListRunsQuery({ limit: 100, offset: 0 })).toEqual({
        limit: 100,
        offset: 0,
      });
    });

    it("rejects out-of-range, empty, whitespace, non-integer, or unknown query parameters", () => {
      expect(() => decodeListRunsQuery({ limit: "0" })).toThrow();
      expect(() => decodeListRunsQuery({ limit: "101" })).toThrow();
      expect(() => decodeListRunsQuery({ limit: "" })).toThrow();
      expect(() => decodeListRunsQuery({ limit: "abc" })).toThrow();
      expect(() => decodeListRunsQuery({ limit: "12.5" })).toThrow();
      expect(() => decodeListRunsQuery({ offset: "-1" })).toThrow();
      expect(() => decodeListRunsQuery({ url: "   " })).toThrow();
      expect(() => decodeListRunsQuery({ search: "   " })).toThrow();
      expect(() =>
        decodeListRunsQuery({ throttlingMethod: "invalid" }),
      ).toThrow();
      expect(() => decodeListRunsQuery({ unknown: "1" })).toThrow();
    });

    it("validates paginated runs response while rejecting leaked disk paths", () => {
      const valid = decodeListRunsResponse({
        runs: [sampleRunItem],
        total: 1,
        limit: 50,
        offset: 0,
      });
      expect(valid.runs[0]?.hasHtmlReport).toBe(true);

      expect(() =>
        decodeListRunsResponse({
          runs: [{ ...sampleRunItem, htmlReportPath: "/tmp/report.html" }],
          total: 1,
          limit: 50,
          offset: 0,
        }),
      ).toThrow();
    });
  });

  describe("Run Detail, Diff, Job & SSE Event Schemas", () => {
    it("validates run detail and pairwise diff query/response envelopes", () => {
      expect(decodeRunDetail(sampleRunDetail).id).toBe(sampleRunDetail.id);
      expect(
        decodeDiffQuery({
          baseline: "111111",
          comparison: "222222",
        }),
      ).toEqual({
        baseline: "111111",
        comparison: "222222",
      });
      expect(() => decodeDiffQuery({ baseline: "111111" })).toThrow();
      expect(() =>
        decodeDiffQuery({
          baseline: "   ",
          comparison: "222222",
        }),
      ).toThrow();
      expect(() =>
        decodeDiffQuery({
          baseline: "111111",
          comparison: "   ",
        }),
      ).toThrow();

      const diffPayload = decodeDiffResponse({
        baseline: sampleRunDetail,
        comparison: sampleRunDetail,
        deltas: {
          scores: {
            performanceScore: 0,
            accessibilityScore: 0,
            bestPracticesScore: 0,
            seoScore: 0,
          },
          metrics: {
            lcpMs: 0,
            cls: 0,
            tbtMs: 0,
            fcpMs: 0,
            siMs: 0,
            ttfbMs: 0,
          },
          insights: {
            resolved: [],
            regressed: [{ id: "render-blocking", title: "Render blocking" }],
            clsCulpritDelta: -1,
          },
        },
      });
      expect(diffPayload.deltas.insights.clsCulpritDelta).toBe(-1);
    });

    it("validates AuditJob, active lookup, and SSE progress/complete/error events", () => {
      const progressEvent = decodeProgressEvent({
        jobId: "job-1",
        status: "running",
        stage: "navigating",
        message: "Navigating to https://example.com/",
        runIndex: 0,
        totalRuns: 1,
        timestamp: "2026-11-10T20:00:01.000Z",
      });

      const job = decodeAuditJob({
        id: "job-1",
        url: "https://example.com/",
        formFactor: "mobile",
        throttlingMethod: "simulate",
        runs: 1,
        categories: ["performance", "accessibility", "best-practices", "seo"],
        status: "running",
        startedAt: "2026-11-10T20:00:00.000Z",
        completedAt: null,
        latestProgress: progressEvent,
        runId: null,
        error: null,
      });

      expect(decodeTriggerResponse({ job }).job.id).toBe("job-1");
      expect(decodeActiveJobResponse({ active: true, job }).active).toBe(true);
      expect(decodeActiveJobResponse({ active: false, job: null }).job).toBe(
        null,
      );
      expect(() =>
        decodeActiveJobResponse({ active: true, job: null }),
      ).toThrow();

      expect(
        decodeCompleteEvent({
          jobId: "job-1",
          status: "completed",
          runId: sampleRunDetail.id,
          run: sampleRunDetail,
        }).runId,
      ).toBe(sampleRunDetail.id);

      expect(
        decodeErrorEvent({
          jobId: "job-1",
          status: "failed",
          error: {
            code: "BROWSER_NOT_FOUND",
            message: "No Chromium browser found",
          },
        }).error.code,
      ).toBe("BROWSER_NOT_FOUND");
    });
  });
});
