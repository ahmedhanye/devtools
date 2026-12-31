import type { LighthouseRunRecord } from "@devtools/lighthouse/contracts";

import {
  type ColorOptions,
  type TerminalColors,
  getColors,
} from "../../../shared/terminal";
import {
  CWV_METRIC_SPECS,
  SCORE_CATEGORY_SPECS,
  colorizeDelta,
  formatMetricValue,
  formatSignedNumber,
  formatTimestampUtc,
} from "./terminal-helpers";

export interface InsightDiffSummary {
  readonly resolved: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
  }>;
  readonly regressed: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
  }>;
  readonly clsCulpritDelta: number | null;
}

function formatTableHeader(label: string): string[] {
  return [
    `  ${label.padEnd(18)} ${"Baseline".padStart(10)} ${"Comparison".padStart(12)} ${"Delta".padStart(12)}`,
    "─".repeat(68),
  ];
}

function formatDiffCell(
  curr: number | null,
  prev: number | null,
  width: number,
  formatVal: (v: number) => string,
  higherIsBetter: boolean,
  c: TerminalColors,
): string {
  if (curr === null || prev === null) {
    return c.dim("N/A".padStart(width));
  }
  const delta = curr - prev;
  return colorizeDelta(
    formatVal(delta).padStart(width),
    delta,
    higherIsBetter,
    c,
  );
}

function formatScoreRow(
  label: string,
  baseline: number | null,
  comparison: number | null,
  c: TerminalColors,
): string {
  const bPad = String(baseline ?? "N/A").padStart(10);
  const cPad = String(comparison ?? "N/A").padStart(12);
  const dPad = formatDiffCell(
    comparison,
    baseline,
    12,
    (d) => formatSignedNumber(d, 0, ""),
    true,
    c,
  );
  return `  ${label.padEnd(18)} ${bPad} ${cPad}    ${dPad}`;
}

function formatMetricDiffRow(
  run1: LighthouseRunRecord,
  run2: LighthouseRunRecord,
  spec: (typeof CWV_METRIC_SPECS)[number],
  c: TerminalColors,
): string {
  const m1 = run1[spec.key];
  const m2 = run2[spec.key];
  const bPad = formatMetricValue(m1, spec).padStart(10);
  const cPad = formatMetricValue(m2, spec).padStart(12);
  const dPad = formatDiffCell(
    m2,
    m1,
    12,
    (d) => formatSignedNumber(d, spec.digits, spec.unit),
    false,
    c,
  );
  return `  ${spec.diffLabel.padEnd(18)} ${bPad} ${cPad}    ${dPad}`;
}

function hasInsightDiffChanges(insightDiff: InsightDiffSummary): boolean {
  const hasCulpritDelta =
    insightDiff.clsCulpritDelta !== null && insightDiff.clsCulpritDelta !== 0;
  return (
    insightDiff.resolved.length > 0 ||
    insightDiff.regressed.length > 0 ||
    hasCulpritDelta
  );
}

function formatInsightDiffSection(
  insightDiff: InsightDiffSummary | undefined,
  c: TerminalColors,
): string[] {
  if (!insightDiff || !hasInsightDiffChanges(insightDiff)) {
    return [];
  }
  const lines = ["─".repeat(68), c.bold("Insight Audits & Culprits:")];
  if (insightDiff.resolved.length > 0) {
    lines.push(
      `  ${c.green("✔ Resolved:")} ${insightDiff.resolved.map((r) => r.title).join(", ")}`,
    );
  }
  if (insightDiff.regressed.length > 0) {
    lines.push(
      `  ${c.red("✖ Regressed:")} ${insightDiff.regressed.map((r) => r.title).join(", ")}`,
    );
  }
  if (
    insightDiff.clsCulpritDelta !== null &&
    insightDiff.clsCulpritDelta !== 0
  ) {
    const sign = formatSignedNumber(insightDiff.clsCulpritDelta, 0, "");
    lines.push(
      `  CLS Culprits Delta: ${colorizeDelta(sign, insightDiff.clsCulpritDelta, false, c)}`,
    );
  }
  return lines;
}

/**
 * Formats pairwise comparison between two audit runs into a side-by-side delta table.
 *
 * @param run1 - Baseline run row.
 * @param run2 - Comparison run row.
 * @param insightDiff - Optional status differences between Insight audits and CLS culprits.
 * @param options - Optional terminal color configuration.
 * @returns Formatted delta table string.
 */
export function formatTerminalDiff(
  run1: LighthouseRunRecord,
  run2: LighthouseRunRecord,
  insightDiff?: InsightDiffSummary,
  options: ColorOptions = {},
): string {
  const c = getColors(options);
  return [
    "",
    c.bold("Lighthouse Pairwise Audit Comparison:"),
    `  Baseline:   ${c.cyan(run1.id.slice(0, 8))} (${run1.formFactor}) ${run1.url} [${formatTimestampUtc(run1.createdAt)}]`,
    `  Comparison: ${c.cyan(run2.id.slice(0, 8))} (${run2.formFactor}) ${run2.url} [${formatTimestampUtc(run2.createdAt)}]`,
    "═".repeat(68),
    c.bold("Category Scores:"),
    ...formatTableHeader("Category"),
    ...SCORE_CATEGORY_SPECS.map((spec) =>
      formatScoreRow(spec.label, run1[spec.key], run2[spec.key], c),
    ),
    "─".repeat(68),
    c.bold("Core Web Vitals:"),
    ...formatTableHeader("Metric"),
    ...CWV_METRIC_SPECS.map((spec) => formatMetricDiffRow(run1, run2, spec, c)),
    ...formatInsightDiffSection(insightDiff, c),
    "═".repeat(68),
  ].join("\n");
}
