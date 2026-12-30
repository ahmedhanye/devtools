import type {
  LighthouseFailedAudit,
  LighthouseInsightItem,
  RawLhrAuditItem,
  RawLighthouseResult,
} from "../contracts";
import { isFiniteNumber, isRecord, optionalString } from "./normalizer-helpers";

const IGNORED_DISPLAY_MODES = new Set([
  "notApplicable",
  "informative",
  "manual",
]);

const METRIC_AUDIT_IDS = new Set([
  "first-contentful-paint",
  "largest-contentful-paint",
  "total-blocking-time",
  "cumulative-layout-shift",
  "speed-index",
  "interactive",
  "max-potential-fid",
  "interaction-to-next-paint",
  "server-response-time",
  "metrics",
]);

function computeTotalMetricSavings(savings: Record<string, number>): number {
  let sum = 0;
  for (const val of Object.values(savings)) {
    if (isFiniteNumber(val) && val > 0) {
      sum += val;
    }
  }
  return sum;
}

function cleanMetricSavings(raw: unknown): Record<string, number> {
  const clean: Record<string, number> = {};
  if (!isRecord(raw)) {
    return clean;
  }
  for (const [metric, val] of Object.entries(raw)) {
    if (isFiniteNumber(val)) {
      clean[metric] = val;
    }
  }
  return clean;
}

function toInsightItem(
  id: string,
  audit: RawLhrAuditItem,
): LighthouseInsightItem | null {
  const mode = audit.scoreDisplayMode ?? "informative";
  if (mode === "notApplicable") {
    return null;
  }
  return {
    id,
    title: audit.title ?? id,
    description: audit.description ?? "",
    score: isFiniteNumber(audit.score) ? audit.score : null,
    scoreDisplayMode: mode,
    displayValue: optionalString(audit.displayValue),
    metricSavings: cleanMetricSavings(audit.metricSavings),
    replacesAudits: Array.isArray(audit.replacesAudits)
      ? audit.replacesAudits.filter(
          (item): item is string => typeof item === "string",
        )
      : [],
  };
}

/**
 * Extracts and prioritizes Lighthouse v13 `*-insight` audits.
 */
export function extractInsights(
  audits: Record<string, RawLhrAuditItem | undefined>,
): ReadonlyArray<LighthouseInsightItem> {
  const insights: LighthouseInsightItem[] = [];

  for (const [key, audit] of Object.entries(audits)) {
    const id = audit?.id ?? key;
    if (!audit || !id.endsWith("-insight")) continue;
    const item = toInsightItem(id, audit);
    if (item !== null) {
      insights.push(item);
    }
  }

  return insights.toSorted((a, b) => {
    const aFailed = a.score !== null && a.score < 1 ? 0 : 1;
    const bFailed = b.score !== null && b.score < 1 ? 0 : 1;
    if (aFailed !== bFailed) {
      return aFailed - bFailed;
    }
    const savingsDiff =
      computeTotalMetricSavings(b.metricSavings) -
      computeTotalMetricSavings(a.metricSavings);
    return savingsDiff !== 0 ? savingsDiff : a.id.localeCompare(b.id);
  });
}

function indexCategoryRefs(
  map: Map<string, string>,
  categoryId: string,
  refs: ReadonlyArray<{ readonly id?: string }> | undefined,
): void {
  for (const ref of refs ?? []) {
    if (ref.id !== undefined && ref.id.length > 0 && !map.has(ref.id)) {
      map.set(ref.id, categoryId);
    }
  }
}

function buildAuditCategoryMap(
  categories: RawLighthouseResult["categories"],
): Map<string, string> {
  const map = new Map<string, string>();
  if (!categories) return map;

  for (const [catKey, cat] of Object.entries(categories)) {
    indexCategoryRefs(map, cat?.id ?? catKey, cat?.auditRefs);
  }
  return map;
}

function isFailingAudit(mode: string, score: number | null): boolean {
  if (IGNORED_DISPLAY_MODES.has(mode)) return false;
  return mode === "error" || (score !== null && score < 0.9);
}

function toFailedAudit(
  id: string,
  audit: RawLhrAuditItem,
  categoryMap: Map<string, string>,
): LighthouseFailedAudit | null {
  const mode = audit.scoreDisplayMode ?? "binary";
  const score = isFiniteNumber(audit.score) ? audit.score : null;
  if (!isFailingAudit(mode, score)) {
    return null;
  }
  return {
    id,
    title: audit.title ?? id,
    description: audit.description ?? "",
    category: categoryMap.get(id) ?? null,
    score,
    scoreDisplayMode: mode,
    displayValue: optionalString(audit.displayValue),
  };
}

/**
 * Extracts non-insight failed or warning audits (`score < 0.9` or `scoreDisplayMode === 'error'`).
 */
export function extractFailedAudits(
  lhr: RawLighthouseResult,
  audits: Record<string, RawLhrAuditItem | undefined>,
): LighthouseFailedAudit[] {
  const categoryMap = buildAuditCategoryMap(lhr.categories);
  const failed: LighthouseFailedAudit[] = [];

  for (const [key, audit] of Object.entries(audits)) {
    const id = audit?.id ?? key;
    if (!audit || id.endsWith("-insight") || METRIC_AUDIT_IDS.has(id)) continue;
    const entry = toFailedAudit(id, audit, categoryMap);
    if (entry !== null) {
      failed.push(entry);
    }
  }

  return failed.toSorted((a, b) => (a.score ?? 0) - (b.score ?? 0));
}
