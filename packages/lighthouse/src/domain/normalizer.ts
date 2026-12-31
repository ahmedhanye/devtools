import { STRICT_DECODE_OPTIONS } from "@devtools/core";
import * as Schema from "effect/Schema";

import {
  LighthouseRunSummaryDataSchema,
  type LighthouseCategoryScores,
  type LighthouseCoreWebVitals,
  type LighthouseMedianMetadata,
  type NormalizedLighthouseRun,
  type RawLighthouseResult,
} from "../contracts";
import {
  extractClsCulprits,
  extractLcpAttribution,
  extractTtfbMs,
} from "./normalizer-attributions";
import { extractFailedAudits, extractInsights } from "./normalizer-audits";
import { toFiniteMetric, toPercentageScore } from "./normalizer-helpers";

/**
 * Normalizes a raw Lighthouse v13 Result (`LHR`) into hot category scores, Core Web Vitals,
 * and a validated warm `LighthouseRunSummaryData` payload.
 *
 * @param lhr - Raw Lighthouse v13 Result object.
 * @param medianMetadata - Optional multi-run distribution metadata when `--runs > 1`.
 * @returns Normalized scores, Core Web Vitals, and warm summary JSON.
 */
export function normalizeLhr(
  lhr: RawLighthouseResult,
  medianMetadata: LighthouseMedianMetadata | null = null,
): NormalizedLighthouseRun {
  const categories = lhr.categories ?? {};
  const audits = lhr.audits ?? {};

  const scores: LighthouseCategoryScores = {
    performanceScore: toPercentageScore(categories.performance?.score),
    accessibilityScore: toPercentageScore(categories.accessibility?.score),
    bestPracticesScore: toPercentageScore(categories["best-practices"]?.score),
    seoScore: toPercentageScore(categories.seo?.score),
  };

  const metrics: LighthouseCoreWebVitals = {
    lcpMs: toFiniteMetric(audits["largest-contentful-paint"]),
    cls: toFiniteMetric(audits["cumulative-layout-shift"]),
    tbtMs: toFiniteMetric(audits["total-blocking-time"]),
    fcpMs: toFiniteMetric(audits["first-contentful-paint"]),
    siMs: toFiniteMetric(audits["speed-index"]),
    ttfbMs: extractTtfbMs(audits),
  };

  const { lcpElement, lcpPhases } = extractLcpAttribution(audits);
  const clsCulprits = extractClsCulprits(audits);
  const insights = extractInsights(audits);
  const failedAudits = extractFailedAudits(lhr, audits);

  const rawRuntimeError = lhr.runtimeError;
  const runtimeError =
    rawRuntimeError &&
    typeof rawRuntimeError.code === "string" &&
    rawRuntimeError.code !== "NO_ERROR"
      ? {
          code: rawRuntimeError.code,
          message:
            typeof rawRuntimeError.message === "string"
              ? rawRuntimeError.message
              : "",
        }
      : null;

  const summaryResult = Schema.decodeUnknownResult(
    LighthouseRunSummaryDataSchema,
    STRICT_DECODE_OPTIONS,
  )({
    lcpElement,
    lcpPhases,
    clsCulprits,
    insights,
    failedAudits,
    runWarnings: Array.isArray(lhr.runWarnings)
      ? lhr.runWarnings.filter((w): w is string => typeof w === "string")
      : [],
    runtimeError,
    medianMetadata,
  });
  if (summaryResult._tag === "Failure") {
    throw summaryResult.failure;
  }

  const requestedUrl =
    lhr.requestedUrl ?? lhr.finalDisplayedUrl ?? lhr.finalUrl ?? "";
  const finalUrl = lhr.finalDisplayedUrl ?? lhr.finalUrl ?? requestedUrl;

  return {
    requestedUrl,
    finalUrl,
    scores,
    metrics,
    summary: summaryResult.success,
  };
}
