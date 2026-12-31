import type {
  LighthouseDiffResponse,
  LighthouseInsightItem,
  LighthouseRunListItem,
} from "@devtools/lighthouse/schemas";

import {
  computeDelta,
  formatCwvValue,
  formatShortTimestamp,
} from "@/entities/lighthouse-run";

export type SeriesKey =
  | "performanceScore"
  | "accessibilityScore"
  | "bestPracticesScore"
  | "seoScore"
  | "lcpMs"
  | "siMs"
  | "fcpMs"
  | "tbtMs"
  | "cls";

export type CompareTrendDatum = Pick<LighthouseRunListItem, SeriesKey> & {
  runId: string;
  axisLabel: string;
  run: LighthouseRunListItem;
};

export type VerdictTone = "success" | "warning" | "destructive" | "neutral";

export function formatSeriesValue(
  key: SeriesKey,
  value: number | null,
): string {
  if (value === null) {
    return "—";
  }
  if (key === "cls") {
    return value.toFixed(3);
  }
  return key.endsWith("Ms")
    ? `${Math.round(value)} ms`
    : String(Math.round(value));
}

export function formatSeriesDelta(
  key: SeriesKey,
  value: number | null,
  baselineValue: number | null,
  higherIsBetter: boolean,
): { text: string; toneClass: string } | null {
  const delta = computeDelta(value, baselineValue);
  if (delta === null) {
    return null;
  }
  if (delta === 0) {
    return { text: "0", toneClass: "text-muted-foreground" };
  }
  const improved = higherIsBetter ? delta > 0 : delta < 0;
  const sign = delta > 0 ? "+" : "";
  const text =
    key === "cls"
      ? `${sign}${delta.toFixed(3)}`
      : key.endsWith("Ms")
        ? `${sign}${Math.round(delta)} ms`
        : `${sign}${Math.round(delta)}`;
  return {
    text,
    toneClass: improved
      ? "text-success-subtle-foreground"
      : "text-destructive-subtle-foreground",
  };
}

export function extractRunIdFromPayload(payload: unknown): string | null {
  const first: unknown = Array.isArray(payload) ? payload[0] : undefined;
  const inner: unknown =
    typeof first === "object" && first !== null && "payload" in first
      ? first.payload
      : undefined;
  return typeof inner === "object" &&
    inner !== null &&
    "runId" in inner &&
    typeof inner.runId === "string"
    ? inner.runId
    : null;
}

export function buildCompareTrendData(
  runs: readonly LighthouseRunListItem[],
  timeZone?: string,
): CompareTrendDatum[] {
  return runs.map((run) => ({
    runId: run.id,
    axisLabel: formatShortTimestamp(run.createdAt, timeZone),
    run,
    performanceScore: run.performanceScore,
    accessibilityScore: run.accessibilityScore,
    bestPracticesScore: run.bestPracticesScore,
    seoScore: run.seoScore,
    lcpMs: run.lcpMs,
    siMs: run.siMs,
    fcpMs: run.fcpMs,
    tbtMs: run.tbtMs,
    cls: run.cls,
  }));
}

export function pluralizeInsights(count: number): string {
  return `${count} ${count === 1 ? "insight" : "insights"}`;
}

export function buildMixedVerdict(
  perfDelta: number | null,
  resolvedCount: number,
  regressedCount: number,
): { tone: VerdictTone; headline: string; subline: string } {
  const perfText =
    perfDelta === null
      ? "Some insights improved while new regressions appeared."
      : `Performance ${perfDelta > 0 ? `+${perfDelta}` : perfDelta} pts overall, with ${regressedCount > 0 ? "new regressions" : "resolved insights"} to review.`;
  const headline =
    regressedCount > 0
      ? `Mixed changes: ${resolvedCount} resolved, ${regressedCount} regressed`
      : `Mixed changes: ${pluralizeInsights(resolvedCount)} resolved, Performance ${perfDelta ?? 0} pts`;
  return {
    tone: "warning",
    headline,
    subline: perfText,
  };
}

export function buildRegressionVerdict(
  perfDelta: number | null,
  regressedCount: number,
): { tone: VerdictTone; headline: string; subline: string } {
  const perfSuffix =
    perfDelta !== null && perfDelta < 0
      ? ` (Performance ${perfDelta} pts)`
      : "";
  const subline =
    regressedCount > 0
      ? `Newly failing ${pluralizeInsights(regressedCount)} compared to baseline.`
      : "Performance score dropped relative to baseline.";
  return {
    tone: "destructive",
    headline: `Regression detected${perfSuffix}`,
    subline,
  };
}

export function buildImprovedVerdict(
  perfDelta: number | null,
  lcpDelta: number | null,
  resolvedCount: number,
): { tone: VerdictTone; headline: string; subline: string } {
  const perfSuffix =
    perfDelta !== null && perfDelta > 0
      ? ` (Performance +${perfDelta} pts)`
      : "";
  const lcpNote =
    lcpDelta !== null && lcpDelta < 0
      ? ` LCP improved by ${Math.abs(Math.round(lcpDelta))} ms.`
      : "";
  return {
    tone: "success",
    headline: `Improved${perfSuffix} with ${pluralizeInsights(resolvedCount)} fixed`,
    subline: `Zero new regressions introduced.${lcpNote}`,
  };
}

export function classifyPerfDelta(
  perfDelta: number | null,
): "improved" | "regressed" | "flat" {
  if (perfDelta === null || perfDelta === 0) {
    return "flat";
  }
  return perfDelta > 0 ? "improved" : "regressed";
}

export function summarizeDiffVerdict(diff: LighthouseDiffResponse): {
  tone: VerdictTone;
  headline: string;
  subline: string;
} {
  const perfDelta = diff.deltas.scores.performanceScore;
  const lcpDelta = diff.deltas.metrics.lcpMs;
  const resolvedCount = diff.deltas.insights.resolved.length;
  const regressedCount = diff.deltas.insights.regressed.length;
  const perfTrend = classifyPerfDelta(perfDelta);
  const hasImprovement = perfTrend === "improved" || resolvedCount > 0;
  const hasRegression = perfTrend === "regressed" || regressedCount > 0;

  if (hasImprovement && hasRegression) {
    return buildMixedVerdict(perfDelta, resolvedCount, regressedCount);
  }
  if (hasRegression) {
    return buildRegressionVerdict(perfDelta, regressedCount);
  }
  if (hasImprovement) {
    return buildImprovedVerdict(perfDelta, lcpDelta, resolvedCount);
  }
  return {
    tone: "neutral",
    headline: "No major score or insight transitions",
    subline: "Performance score and insight statuses match the baseline run.",
  };
}

export function formatPrimarySavings(
  insight: LighthouseInsightItem | undefined,
): string | null {
  if (!insight) {
    return null;
  }
  const entry = Object.entries(insight.metricSavings).find(
    ([, val]) => val > 0,
  );
  if (!entry) {
    return null;
  }
  const [metric, value] = entry;
  return metric === "CLS"
    ? `${metric} ${value.toFixed(2)}`
    : `${metric} ${Math.round(value)} ms`;
}

export function formatInsightDescription(description: string): string {
  return description
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

const INSIGHT_STATUS_FALLBACKS: Record<
  "resolved" | "regressed",
  { before: string; after: string }
> = {
  resolved: { before: "Failed", after: "Passed" },
  regressed: { before: "Passed", after: "Failed" },
};

export function pickDisplayValue(
  insight: LighthouseInsightItem | undefined,
  fallback: string,
): string {
  return insight?.displayValue ?? fallback;
}

export function resolveInsightAuditRowData(
  itemId: string,
  baselineInsights: ReadonlyMap<string, LighthouseInsightItem>,
  comparisonInsights: ReadonlyMap<string, LighthouseInsightItem>,
  variant: "resolved" | "regressed",
): {
  savings: string | null;
  beforeVal: string;
  afterVal: string;
  description: string | undefined;
} {
  const base = baselineInsights.get(itemId);
  const comp = comparisonInsights.get(itemId);
  const fallbacks = INSIGHT_STATUS_FALLBACKS[variant];
  return {
    savings: formatPrimarySavings(variant === "resolved" ? base : comp),
    beforeVal: pickDisplayValue(base, fallbacks.before),
    afterVal: pickDisplayValue(comp, fallbacks.after),
    description: comp?.description ?? base?.description,
  };
}

export function buildMsCwvMetric(
  label: string,
  key: "lcpMs" | "tbtMs",
  diff: LighthouseDiffResponse,
): {
  label: string;
  a: string;
  b: string;
  delta: number | null;
  unit: string;
} {
  const rawDelta = diff.deltas.metrics[key];
  return {
    label,
    a: formatCwvValue(key, diff.baseline[key]),
    b: formatCwvValue(key, diff.comparison[key]),
    delta: rawDelta === null ? null : Math.round(rawDelta),
    unit: " ms",
  };
}
