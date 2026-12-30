import type {
  AttributedElement,
  ClsCulprit,
  ClsCulpritCause,
  LcpPhaseBreakdown,
  RawLhrAuditItem,
} from "../contracts";
import {
  findNodeInDetailsItems,
  isFiniteNumber,
  isRecord,
  parseNodeValue,
  toFiniteMetric,
} from "./normalizer-helpers";

type MutableLcpPhases = {
  timeToFirstByteMs: number | null;
  resourceLoadDelayMs: number | null;
  resourceLoadDurationMs: number | null;
  elementRenderDelayMs: number | null;
};

const SUBPART_TO_PHASE: Readonly<Record<string, keyof MutableLcpPhases>> = {
  timeToFirstByte: "timeToFirstByteMs",
  resourceLoadDelay: "resourceLoadDelayMs",
  resourceLoadDuration: "resourceLoadDurationMs",
  elementRenderDelay: "elementRenderDelayMs",
};

function readDebugTtfb(audit: RawLhrAuditItem | undefined): unknown {
  const debugData = audit?.details?.debugData;
  return isRecord(debugData) ? debugData.serverResponseTime : undefined;
}

function readMetricsTtfb(audit: RawLhrAuditItem | undefined): unknown {
  const items = audit?.details?.items;
  const first: unknown = Array.isArray(items) ? items[0] : undefined;
  return isRecord(first) ? first.timeToFirstByte : undefined;
}

/**
 * Resolves Time to First Byte (TTFB) in milliseconds using the 3-source fallback chain in Lighthouse v13.7.0:
 * 1. `lhr.audits['server-response-time']?.numericValue`
 * 2. `lhr.audits['document-latency-insight']?.details?.debugData?.serverResponseTime`
 * 3. `lhr.audits['metrics']?.details?.items?.[0]?.timeToFirstByte`
 */
export function extractTtfbMs(
  audits: Record<string, RawLhrAuditItem | undefined>,
): number | null {
  const candidates: unknown[] = [
    toFiniteMetric(audits["server-response-time"]),
    readDebugTtfb(audits["document-latency-insight"]),
    readMetricsTtfb(audits.metrics),
  ];
  return candidates.find(isFiniteNumber) ?? null;
}

/**
 * Extracts the 4 LCP phase durations from the `lcp-breakdown-insight` subparts table.
 */
function resolveLcpPhaseKey(item: unknown): {
  readonly key: keyof MutableLcpPhases;
  readonly duration: number;
} | null {
  if (!isRecord(item) || !isFiniteNumber(item.duration)) return null;
  if (typeof item.subpart !== "string") return null;
  const key = SUBPART_TO_PHASE[item.subpart];
  return key !== undefined ? { key, duration: item.duration } : null;
}

function extractLcpPhasesFromTable(
  rawTable: unknown,
): LcpPhaseBreakdown | null {
  if (!isRecord(rawTable) || rawTable.type !== "table") return null;
  if (!Array.isArray(rawTable.items)) return null;

  const phases: MutableLcpPhases = {
    timeToFirstByteMs: null,
    resourceLoadDelayMs: null,
    resourceLoadDurationMs: null,
    elementRenderDelayMs: null,
  };
  let foundAny = false;

  for (const item of rawTable.items) {
    const parsed = resolveLcpPhaseKey(item);
    if (parsed === null) continue;
    phases[parsed.key] = parsed.duration;
    foundAny = true;
  }

  return foundAny ? phases : null;
}

const LCP_ELEMENT_AUDIT_ORDER = [
  "lcp-breakdown-insight",
  "lcp-discovery-insight",
  "largest-contentful-paint-element",
] as const;

/**
 * Extracts the LCP `AttributedElement` and 4 phase subparts from `lcp-breakdown-insight`,
 * falling back to `lcp-discovery-insight` and legacy `largest-contentful-paint-element`.
 */
export function extractLcpAttribution(
  audits: Record<string, RawLhrAuditItem | undefined>,
): {
  lcpElement: AttributedElement | null;
  lcpPhases: LcpPhaseBreakdown | null;
} {
  const breakdownItems = audits["lcp-breakdown-insight"]?.details?.items;
  const lcpPhases = Array.isArray(breakdownItems)
    ? extractLcpPhasesFromTable(breakdownItems[0])
    : null;

  let lcpElement: AttributedElement | null = null;
  for (const auditId of LCP_ELEMENT_AUDIT_ORDER) {
    const items = audits[auditId]?.details?.items;
    if (!Array.isArray(items)) continue;
    lcpElement = findNodeInDetailsItems(items);
    if (lcpElement !== null) break;
  }

  return { lcpElement, lcpPhases };
}

function readExtraString(
  extra: Record<string, unknown> | undefined,
  expectedType: "url" | "node",
  field: "value" | "selector",
): string | null {
  if (extra?.type !== expectedType) return null;
  const val = extra[field];
  return typeof val === "string" ? val : null;
}

function toClsCause(item: unknown): ClsCulpritCause | null {
  if (!isRecord(item) || typeof item.cause !== "string") return null;
  if (item.cause.length === 0) return null;
  const extra = isRecord(item.extra) ? item.extra : undefined;
  return {
    cause: item.cause,
    url: readExtraString(extra, "url", "value"),
    selector: readExtraString(extra, "node", "selector"),
  };
}

function parseClsSubItems(rawSubItems: unknown): ClsCulpritCause[] {
  if (!isRecord(rawSubItems) || !Array.isArray(rawSubItems.items)) {
    return [];
  }
  const causes: ClsCulpritCause[] = [];
  for (const item of rawSubItems.items) {
    const parsed = toClsCause(item);
    if (parsed !== null) {
      causes.push(parsed);
    }
  }
  return causes;
}

function extractCulpritsFromTableItems(tableItems: unknown[]): ClsCulprit[] {
  const culprits: ClsCulprit[] = [];
  for (const row of tableItems) {
    if (!isRecord(row)) continue;
    const element = parseNodeValue(row.node);
    if (!element) continue;
    culprits.push({
      element,
      score: isFiniteNumber(row.score) ? row.score : 0,
      causes: parseClsSubItems(row.subItems),
    });
  }
  return culprits;
}

/**
 * Extracts CLS culprits from `cls-culprits-insight` (filtering out Row 0 `node.type === 'text'` cluster headers),
 * with fallback to the hidden `layout-shifts` table.
 */
export function extractClsCulprits(
  audits: Record<string, RawLhrAuditItem | undefined>,
): ClsCulprit[] {
  const insightItems = audits["cls-culprits-insight"]?.details?.items;
  if (Array.isArray(insightItems)) {
    const culprits = insightItems.flatMap((clusterTable) =>
      isRecord(clusterTable) && Array.isArray(clusterTable.items)
        ? extractCulpritsFromTableItems(clusterTable.items)
        : [],
    );
    if (culprits.length > 0) {
      return culprits;
    }
  }

  const fallbackItems = audits["layout-shifts"]?.details?.items;
  return Array.isArray(fallbackItems)
    ? extractCulpritsFromTableItems(fallbackItems)
    : [];
}
