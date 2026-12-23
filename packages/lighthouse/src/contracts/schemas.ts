import { IsoDateTimeStringSchema } from "@devtools/core";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

/**
 * Supported Lighthouse emulation form factors.
 */
export const LighthouseFormFactorSchema = Schema.Literals([
  "mobile",
  "desktop",
]);

/**
 * Type alias for {@link LighthouseFormFactorSchema}.
 */
export type LighthouseFormFactor = typeof LighthouseFormFactorSchema.Type;

/**
 * Supported Lighthouse network and CPU throttling mechanisms.
 *
 * - `"simulate"`: Lantern mathematical simulation (default).
 * - `"devtools"`: Live CDP packet and CPU rate throttling.
 * - `"provided"`: Host-level or unthrottled network/CPU.
 */
export const LighthouseThrottlingMethodSchema = Schema.Literals([
  "simulate",
  "devtools",
  "provided",
]);

/**
 * Type alias for {@link LighthouseThrottlingMethodSchema}.
 */
export type LighthouseThrottlingMethod =
  typeof LighthouseThrottlingMethodSchema.Type;

/**
 * Standard 4 Lighthouse category identifiers.
 */
export const LighthouseCategoryIdSchema = Schema.Literals([
  "performance",
  "accessibility",
  "best-practices",
  "seo",
]);

/**
 * Type alias for {@link LighthouseCategoryIdSchema}.
 */
export type LighthouseCategoryId = typeof LighthouseCategoryIdSchema.Type;

/**
 * Default Lighthouse categories audited when `categories` is omitted.
 *
 * @remarks
 * Explicitly restricts gathering to the 4 standard categories so Lighthouse v13
 * experimental `agentic-browsing` gatherers do not execute unless requested.
 */
export const DEFAULT_LIGHTHOUSE_CATEGORIES: readonly LighthouseCategoryId[] = [
  "performance",
  "accessibility",
  "best-practices",
  "seo",
] as const;

/**
 * Bounding rectangle coordinates of a DOM element in viewport/page CSS pixels.
 */
export const ElementBoundingRectSchema = Schema.Struct({
  top: Schema.Finite,
  bottom: Schema.Finite,
  left: Schema.Finite,
  right: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});

/**
 * Type alias for {@link ElementBoundingRectSchema}.
 */
export type ElementBoundingRect = typeof ElementBoundingRectSchema.Type;

/**
 * Normalized DOM element attribution extracted from Lighthouse `NodeValue` items.
 */
export const AttributedElementSchema = Schema.Struct({
  selector: Schema.String,
  snippet: Schema.NullOr(Schema.String),
  nodeLabel: Schema.NullOr(Schema.String),
  path: Schema.NullOr(Schema.String),
  lhId: Schema.NullOr(Schema.String),
  boundingRect: Schema.NullOr(ElementBoundingRectSchema),
});

/**
 * Type alias for {@link AttributedElementSchema}.
 */
export type AttributedElement = typeof AttributedElementSchema.Type;

/**
 * Four Largest Contentful Paint (LCP) phase durations in milliseconds extracted from `lcp-breakdown-insight`.
 */
export const LcpPhaseBreakdownSchema = Schema.Struct({
  timeToFirstByteMs: Schema.NullOr(Schema.Finite),
  resourceLoadDelayMs: Schema.NullOr(Schema.Finite),
  resourceLoadDurationMs: Schema.NullOr(Schema.Finite),
  elementRenderDelayMs: Schema.NullOr(Schema.Finite),
});

/**
 * Type alias for {@link LcpPhaseBreakdownSchema}.
 */
export type LcpPhaseBreakdown = typeof LcpPhaseBreakdownSchema.Type;

/**
 * Root-cause attribution entry for a Cumulative Layout Shift (CLS) cluster item.
 */
export const ClsCulpritCauseSchema = Schema.Struct({
  cause: Schema.String,
  url: Schema.NullOr(Schema.String),
  selector: Schema.NullOr(Schema.String),
});

/**
 * Type alias for {@link ClsCulpritCauseSchema}.
 */
export type ClsCulpritCause = typeof ClsCulpritCauseSchema.Type;

/**
 * Attributed DOM element contributing to Cumulative Layout Shift (CLS) paired with its shift score and causes.
 */
export const ClsCulpritSchema = Schema.Struct({
  element: AttributedElementSchema,
  score: Schema.Finite,
  causes: Schema.Array(ClsCulpritCauseSchema),
});

/**
 * Type alias for {@link ClsCulpritSchema}.
 */
export type ClsCulprit = typeof ClsCulpritSchema.Type;

const BaseAuditDiagnosticFields = {
  id: Schema.String,
  title: Schema.String,
  description: Schema.String,
  score: Schema.NullOr(Schema.Finite),
  scoreDisplayMode: Schema.String,
  displayValue: Schema.NullOr(Schema.String),
};

/**
 * Normalized Lighthouse v13 `*-insight` diagnostic item.
 */
export const LighthouseInsightItemSchema = Schema.Struct({
  ...BaseAuditDiagnosticFields,
  metricSavings: Schema.Record(Schema.String, Schema.Finite),
  replacesAudits: Schema.Array(Schema.String),
});

/**
 * Type alias for {@link LighthouseInsightItemSchema}.
 */
export type LighthouseInsightItem = typeof LighthouseInsightItemSchema.Type;

/**
 * Compact actionable diagnostic for a non-insight failed or warning audit.
 */
export const LighthouseFailedAuditSchema = Schema.Struct({
  ...BaseAuditDiagnosticFields,
  category: Schema.NullOr(Schema.String),
});

/**
 * Type alias for {@link LighthouseFailedAuditSchema}.
 */
export type LighthouseFailedAudit = typeof LighthouseFailedAuditSchema.Type;

/**
 * Multi-run distribution metadata recorded when `--runs <N>` executes multiple iterations.
 */
export const LighthouseMedianMetadataSchema = Schema.Struct({
  totalRuns: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  selectedRunIndex: Schema.Int.pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  medianFcpMs: Schema.Finite,
  medianInteractiveMs: Schema.Finite,
  runDistances: Schema.Array(
    Schema.Struct({
      runIndex: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
      fcpMs: Schema.Finite,
      interactiveMs: Schema.Finite,
      distanceSquared: Schema.Finite,
    }),
  ),
});

/**
 * Type alias for {@link LighthouseMedianMetadataSchema}.
 */
export type LighthouseMedianMetadata =
  typeof LighthouseMedianMetadataSchema.Type;

/**
 * Warm structured summary JSON schema (`lighthouse_runs.summary_json`) persisted in SQLite.
 */
export const LighthouseRunSummaryDataSchema = Schema.Struct({
  lcpElement: Schema.NullOr(AttributedElementSchema),
  lcpPhases: Schema.NullOr(LcpPhaseBreakdownSchema),
  clsCulprits: Schema.Array(ClsCulpritSchema),
  insights: Schema.Array(LighthouseInsightItemSchema),
  failedAudits: Schema.Array(LighthouseFailedAuditSchema),
  runWarnings: Schema.Array(Schema.String),
  runtimeError: Schema.NullOr(
    Schema.Struct({
      code: Schema.String,
      message: Schema.String,
    }),
  ),
  medianMetadata: Schema.NullOr(LighthouseMedianMetadataSchema),
});

/**
 * Browser-safe Audit Summary payload type inferred from {@link LighthouseRunSummaryDataSchema}.
 */
export type LighthouseRunSummary = typeof LighthouseRunSummaryDataSchema.Type;

const CategoryScoreFields = {
  performanceScore: Schema.NullOr(Schema.Int),
  accessibilityScore: Schema.NullOr(Schema.Int),
  bestPracticesScore: Schema.NullOr(Schema.Int),
  seoScore: Schema.NullOr(Schema.Int),
};

const CoreWebVitalFields = {
  lcpMs: Schema.NullOr(Schema.Finite),
  cls: Schema.NullOr(Schema.Finite),
  tbtMs: Schema.NullOr(Schema.Finite),
  fcpMs: Schema.NullOr(Schema.Finite),
  siMs: Schema.NullOr(Schema.Finite),
  ttfbMs: Schema.NullOr(Schema.Finite),
};

/**
 * Normalized category scores (`0-100` integer or `null` when skipped/errored).
 */
export const LighthouseCategoryScoresSchema =
  Schema.Struct(CategoryScoreFields);

/**
 * Type alias for {@link LighthouseCategoryScoresSchema}.
 */
export type LighthouseCategoryScores =
  typeof LighthouseCategoryScoresSchema.Type;

/**
 * Normalized Core Web Vitals metrics extracted from a Lighthouse Result (LHR).
 */
export const LighthouseCoreWebVitalsSchema = Schema.Struct(CoreWebVitalFields);

/**
 * Type alias for {@link LighthouseCoreWebVitalsSchema}.
 */
export type LighthouseCoreWebVitals = typeof LighthouseCoreWebVitalsSchema.Type;

/**
 * Lifecycle progress stages emitted during an isolated Lighthouse audit run.
 */
export const LighthouseProgressStageSchema = Schema.Literals([
  "locating_browser",
  "launching_browser",
  "navigating",
  "analyzing",
  "generating_report",
  "complete",
]);

/**
 * Type alias for {@link LighthouseProgressStageSchema}.
 */
export type LighthouseProgressStage = typeof LighthouseProgressStageSchema.Type;

/**
 * Target URL validator enforcing `http://` or `https://` parity across CLI and HTTP API boundaries.
 */
export const AuditTargetUrlSchema = Schema.Trim.pipe(
  Schema.check(Schema.isMinLength(1, { message: "Target URL is required" })),
  Schema.check(
    Schema.makeFilter((value: string) => {
      if (value.length === 0) {
        return undefined;
      }
      let parsed: URL;
      try {
        parsed = new URL(value);
      } catch {
        return `Invalid target URL "${value}": must be a valid http:// or https:// URL`;
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return `Unsupported URL protocol "${parsed.protocol}": only http: and https: are supported`;
      }
      return undefined;
    }),
  ),
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (value) => new URL(value).toString(),
      encode: (value) => value,
    }),
  ),
);

/**
 * Request body schema for `POST /api/lighthouse/audits` and shared audit option validation.
 */
export const TriggerLighthouseAuditRequestSchema = Schema.Struct({
  url: AuditTargetUrlSchema,
  formFactor: Schema.optionalKey(LighthouseFormFactorSchema),
  throttlingMethod: Schema.optionalKey(LighthouseThrottlingMethodSchema),
  runs: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  ),
  categories: Schema.optionalKey(
    Schema.Array(LighthouseCategoryIdSchema).pipe(
      Schema.check(
        Schema.isMinLength(1, {
          message: "Select at least one audit category",
        }),
      ),
    ),
  ),
});

/**
 * Type alias for {@link TriggerLighthouseAuditRequestSchema}.
 */
export type TriggerLighthouseAuditRequest =
  typeof TriggerLighthouseAuditRequestSchema.Type;

/**
 * Normalized audit execution parameters with defaults applied.
 */
export interface NormalizedLighthouseAuditRequest {
  url: string;
  formFactor: LighthouseFormFactor;
  throttlingMethod: LighthouseThrottlingMethod;
  runs: number;
  categories: LighthouseCategoryId[];
}

/**
 * Applies canonical defaults to a validated {@link TriggerLighthouseAuditRequest}.
 *
 * @param input - Validated request or CLI option payload.
 * @returns Fully populated audit parameters with defaults resolved.
 */
export function normalizeLighthouseAuditRequest(
  input: TriggerLighthouseAuditRequest,
): NormalizedLighthouseAuditRequest {
  return {
    url: input.url,
    formFactor: input.formFactor ?? "mobile",
    throttlingMethod: input.throttlingMethod ?? "simulate",
    runs: input.runs ?? 1,
    categories:
      input.categories && input.categories.length > 0
        ? [...input.categories]
        : [...DEFAULT_LIGHTHOUSE_CATEGORIES],
  };
}

const QueryIntSchema = Schema.Union([
  Schema.Int,
  Schema.String.pipe(
    Schema.check(
      Schema.makeFilter(
        (value: string) =>
          /^-?\d+$/.test(value.trim()) || "Expected an integer query parameter",
      ),
    ),
    Schema.decodeTo(
      Schema.Int,
      SchemaTransformation.transform({
        decode: (value) => Number.parseInt(value.trim(), 10),
        encode: (value) => String(value),
      }),
    ),
  ),
]);

/**
 * Query parameter schema for `GET /api/lighthouse/runs`.
 */
export const ListLighthouseRunsQuerySchema = Schema.Struct({
  url: Schema.optionalKey(
    Schema.Trim.pipe(Schema.check(Schema.isMinLength(1))),
  ),
  search: Schema.optionalKey(
    Schema.Trim.pipe(Schema.check(Schema.isMinLength(1))),
  ),
  formFactor: Schema.optionalKey(LighthouseFormFactorSchema),
  throttlingMethod: Schema.optionalKey(LighthouseThrottlingMethodSchema),
  limit: Schema.optionalKey(
    QueryIntSchema.pipe(
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    ),
  ),
  offset: Schema.optionalKey(
    QueryIntSchema.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  ),
});

/**
 * Type alias for {@link ListLighthouseRunsQuerySchema}.
 */
export type ListLighthouseRunsQuery = typeof ListLighthouseRunsQuerySchema.Type;

/**
 * Sanitized historical Audit Run projection returned inside paginated list responses.
 *
 * @remarks
 * Omits heavy `summaryJson` and internal host disk paths (`jsonReportPath`, `htmlReportPath`).
 */
export const LighthouseRunListItemSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  finalUrl: Schema.String,
  formFactor: LighthouseFormFactorSchema,
  throttlingMethod: LighthouseThrottlingMethodSchema,
  performanceScore: Schema.NullOr(Schema.Int),
  accessibilityScore: Schema.NullOr(Schema.Int),
  bestPracticesScore: Schema.NullOr(Schema.Int),
  seoScore: Schema.NullOr(Schema.Int),
  lcpMs: Schema.NullOr(Schema.Finite),
  cls: Schema.NullOr(Schema.Finite),
  tbtMs: Schema.NullOr(Schema.Finite),
  fcpMs: Schema.NullOr(Schema.Finite),
  siMs: Schema.NullOr(Schema.Finite),
  ttfbMs: Schema.NullOr(Schema.Finite),
  durationMs: Schema.Int,
  createdAt: IsoDateTimeStringSchema,
  hasHtmlReport: Schema.Boolean,
});

/**
 * Type alias for {@link LighthouseRunListItemSchema}.
 */
export type LighthouseRunListItem = typeof LighthouseRunListItemSchema.Type;

/**
 * Paginated response envelope for `GET /api/lighthouse/runs`.
 */
export const ListLighthouseRunsResponseSchema = Schema.Struct({
  runs: Schema.Array(LighthouseRunListItemSchema),
  total: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  limit: Schema.Int.pipe(
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  ),
  offset: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
});

/**
 * Type alias for {@link ListLighthouseRunsResponseSchema}.
 */
export type ListLighthouseRunsResponse =
  typeof ListLighthouseRunsResponseSchema.Type;

/**
 * Single Audit Run detail payload returned by `GET /api/lighthouse/runs/:id` and SSE `complete` events.
 */
export const LighthouseRunDetailSchema = Schema.Struct({
  ...LighthouseRunListItemSchema.fields,
  summary: LighthouseRunSummaryDataSchema,
});

/**
 * Type alias for {@link LighthouseRunDetailSchema}.
 */
export type LighthouseRunDetail = typeof LighthouseRunDetailSchema.Type;

/**
 * Query parameter schema for `GET /api/lighthouse/diff`.
 */
export const LighthouseDiffQuerySchema = Schema.Struct({
  baseline: Schema.Trim.pipe(
    Schema.check(
      Schema.isMinLength(1, {
        message: "Query parameter 'baseline' is required",
      }),
    ),
  ),
  comparison: Schema.Trim.pipe(
    Schema.check(
      Schema.isMinLength(1, {
        message: "Query parameter 'comparison' is required",
      }),
    ),
  ),
});

/**
 * Type alias for {@link LighthouseDiffQuerySchema}.
 */
export type LighthouseDiffQuery = typeof LighthouseDiffQuerySchema.Type;

/**
 * Minimal Insight Audit descriptor emitted in pairwise diff transitions.
 */
export const InsightDiffItemSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
});

/**
 * Type alias for {@link InsightDiffItemSchema}.
 */
export type InsightDiffItem = typeof InsightDiffItemSchema.Type;

/**
 * Status transitions comparing failing Insight Audits and CLS culprits between two runs.
 */
export const InsightDiffSummarySchema = Schema.Struct({
  resolved: Schema.Array(InsightDiffItemSchema),
  regressed: Schema.Array(InsightDiffItemSchema),
  clsCulpritDelta: Schema.NullOr(Schema.Int),
});

/**
 * Type alias for {@link InsightDiffSummarySchema}.
 */
export type InsightDiffSummary = typeof InsightDiffSummarySchema.Type;

/**
 * Pairwise category score delta values (`comparison - baseline`).
 */
export const LighthouseScoreDeltasSchema = Schema.Struct({
  performanceScore: Schema.NullOr(Schema.Finite),
  accessibilityScore: Schema.NullOr(Schema.Finite),
  bestPracticesScore: Schema.NullOr(Schema.Finite),
  seoScore: Schema.NullOr(Schema.Finite),
});

/**
 * Type alias for {@link LighthouseScoreDeltasSchema}.
 */
export type LighthouseScoreDeltas = typeof LighthouseScoreDeltasSchema.Type;

/**
 * Pairwise Core Web Vitals delta values (`comparison - baseline`).
 */
export const LighthouseMetricDeltasSchema = Schema.Struct(CoreWebVitalFields);

/**
 * Type alias for {@link LighthouseMetricDeltasSchema}.
 */
export type LighthouseMetricDeltas = typeof LighthouseMetricDeltasSchema.Type;

/**
 * Combined score, metric, and insight deltas between two Audit Runs.
 */
export const LighthouseDiffDeltasSchema = Schema.Struct({
  scores: LighthouseScoreDeltasSchema,
  metrics: LighthouseMetricDeltasSchema,
  insights: InsightDiffSummarySchema,
});

/**
 * Type alias for {@link LighthouseDiffDeltasSchema}.
 */
export type LighthouseDiffDeltas = typeof LighthouseDiffDeltasSchema.Type;

/**
 * Response payload for `GET /api/lighthouse/diff`.
 */
export const LighthouseDiffResponseSchema = Schema.Struct({
  baseline: LighthouseRunDetailSchema,
  comparison: LighthouseRunDetailSchema,
  deltas: LighthouseDiffDeltasSchema,
});

/**
 * Type alias for {@link LighthouseDiffResponseSchema}.
 */
export type LighthouseDiffResponse = typeof LighthouseDiffResponseSchema.Type;

/**
 * Execution lifecycle statuses for a transient daemon-managed Audit Job.
 */
export const AuditJobStatusSchema = Schema.Literals([
  "running",
  "completed",
  "failed",
]);

/**
 * Type alias for {@link AuditJobStatusSchema}.
 */
export type AuditJobStatus = typeof AuditJobStatusSchema.Type;

/**
 * Structured error payload attached to a failed Audit Job and emitted in SSE `error` events.
 */
export const AuditJobErrorSchema = Schema.Struct({
  code: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  message: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
  details: Schema.optionalKey(Schema.Unknown),
});

/**
 * Type alias for {@link AuditJobErrorSchema}.
 */
export type AuditJobError = typeof AuditJobErrorSchema.Type;

/**
 * SSE `progress` event data schema (`event: progress`).
 */
export const AuditSseProgressEventSchema = Schema.Struct({
  jobId: Schema.String,
  status: Schema.Literal("running"),
  stage: LighthouseProgressStageSchema,
  message: Schema.String,
  runIndex: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  ),
  totalRuns: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  ),
  timestamp: IsoDateTimeStringSchema,
});

/**
 * Type alias for {@link AuditSseProgressEventSchema}.
 */
export type AuditSseProgressEvent = typeof AuditSseProgressEventSchema.Type;

/**
 * SSE `complete` event data schema (`event: complete`).
 */
export const AuditSseCompleteEventSchema = Schema.Struct({
  jobId: Schema.String,
  status: Schema.Literal("completed"),
  runId: Schema.String,
  run: LighthouseRunDetailSchema,
});

/**
 * Type alias for {@link AuditSseCompleteEventSchema}.
 */
export type AuditSseCompleteEvent = typeof AuditSseCompleteEventSchema.Type;

/**
 * SSE `error` event data schema (`event: error`).
 */
export const AuditSseErrorEventSchema = Schema.Struct({
  jobId: Schema.String,
  status: Schema.Literal("failed"),
  error: AuditJobErrorSchema,
});

/**
 * Type alias for {@link AuditSseErrorEventSchema}.
 */
export type AuditSseErrorEvent = typeof AuditSseErrorEventSchema.Type;

/**
 * Snapshot representation of a daemon-managed Audit Job returned by trigger and active-job endpoints.
 */
export const AuditJobSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  formFactor: LighthouseFormFactorSchema,
  throttlingMethod: LighthouseThrottlingMethodSchema,
  runs: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1))),
  categories: Schema.Array(LighthouseCategoryIdSchema),
  status: AuditJobStatusSchema,
  startedAt: IsoDateTimeStringSchema,
  completedAt: Schema.NullOr(IsoDateTimeStringSchema),
  latestProgress: Schema.NullOr(AuditSseProgressEventSchema),
  runId: Schema.NullOr(Schema.String),
  error: Schema.NullOr(AuditJobErrorSchema),
});

/**
 * Type alias for {@link AuditJobSchema}.
 */
export type AuditJob = typeof AuditJobSchema.Type;

/**
 * Response envelope returned with `202 Accepted` from `POST /api/lighthouse/audits`.
 */
export const TriggerLighthouseAuditResponseSchema = Schema.Struct({
  job: AuditJobSchema,
});

/**
 * Type alias for {@link TriggerLighthouseAuditResponseSchema}.
 */
export type TriggerLighthouseAuditResponse =
  typeof TriggerLighthouseAuditResponseSchema.Type;

/**
 * Response envelope returned from `GET /api/lighthouse/audits/active` for dashboard reload recovery.
 */
export const ActiveAuditJobResponseSchema = Schema.Union([
  Schema.Struct({ active: Schema.Literal(true), job: AuditJobSchema }),
  Schema.Struct({ active: Schema.Literal(false), job: Schema.Null }),
]);

/**
 * Type alias for {@link ActiveAuditJobResponseSchema}.
 */
export type ActiveAuditJobResponse = typeof ActiveAuditJobResponseSchema.Type;
