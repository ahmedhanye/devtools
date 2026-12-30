import type {
  LighthouseRunListRecord,
  LighthouseRunRecord,
  NormalizedLighthouseRun,
} from "@devtools/lighthouse/contracts";
import * as DateTime from "effect/DateTime";

import { type ColorOptions, getColors } from "../../../shared/terminal";
import {
  CWV_METRIC_SPECS,
  SCORE_CATEGORY_SPECS,
  formatMetricDelta,
  formatMetricValue,
  formatScoreBadge,
  formatScoreDelta,
  formatTimestampUtc,
  getRatingBadge,
} from "./terminal-helpers";

/**
 * Formats a completed Lighthouse audit run into a human-readable terminal table.
 *
 * @param run - Normalized audit result.
 * @param previousRun - Optional previous run row for inline diffing.
 * @param options - Optional terminal color configuration.
 * @returns Color-coded terminal output string.
 */
export function formatTerminalSummary(
  run: NormalizedLighthouseRun,
  previousRun?: LighthouseRunRecord | null,
  options: ColorOptions = {},
): string {
  const c = getColors(options);
  const lines: string[] = [
    "",
    `${c.bold("Lighthouse Audit Report:")} ${c.cyan(run.requestedUrl)}`,
  ];

  if (previousRun) {
    lines.push(
      c.dim(
        `Baseline: Run ${previousRun.id.slice(0, 8)} (${formatTimestampUtc(previousRun.createdAt)})`,
      ),
    );
  }
  lines.push("═".repeat(64));

  lines.push(c.bold("Category Scores:"));
  lines.push(
    ...SCORE_CATEGORY_SPECS.map((spec) => {
      const score = run.scores[spec.key];
      const delta = formatScoreDelta(score, previousRun?.[spec.key], c);
      return `  ${`${spec.label}:`.padEnd(16)} ${formatScoreBadge(score, c)} ${delta}`;
    }),
  );
  lines.push("─".repeat(64));

  lines.push(c.bold("Core Web Vitals:"));
  lines.push(
    ...CWV_METRIC_SPECS.map((spec) => {
      const value = run.metrics[spec.key];
      const valText =
        value === null ? c.dim("N/A") : formatMetricValue(value, spec);
      const rating = getRatingBadge(spec.id, value, c);
      const delta = formatMetricDelta(
        value,
        previousRun?.[spec.key],
        spec.unit,
        spec.digits,
        c,
      );
      return `  ${spec.summaryLabel.padEnd(32)} ${valText.padStart(10)}  ${rating} ${delta}`;
    }),
  );
  lines.push("─".repeat(64));

  if (run.summary.insights.length > 0) {
    lines.push(c.bold("Top Performance Insights:"));
    for (const insight of run.summary.insights.slice(0, 3)) {
      const savings =
        insight.displayValue !== null && insight.displayValue.length > 0
          ? c.yellow(`(${insight.displayValue})`)
          : "";
      lines.push(`  • ${c.cyan(insight.title)} ${savings}`);
    }
    lines.push("═".repeat(64));
  }

  return lines.join("\n");
}

/**
 * Formats a list of historical Lighthouse audit runs into a tabular overview.
 *
 * @param runs - List of run records from SQLite.
 * @param options - Optional terminal color configuration.
 * @returns Formatted table or empty notice.
 */
export function formatTerminalList(
  runs: LighthouseRunListRecord[],
  options: ColorOptions = {},
): string {
  const c = getColors(options);
  if (runs.length === 0) {
    return c.yellow(
      "No audit runs found. Run 'devtools lighthouse <url>' first.",
    );
  }

  const lines: string[] = [
    c.bold(
      `\n${"ID".padEnd(10)} ${"Date".padEnd(20)} ${"Form".padEnd(8)} ${"Perf".padEnd(6)} ${"A11y".padEnd(6)} ${"Best".padEnd(6)} ${"SEO".padEnd(6)} ${"LCP".padEnd(10)} ${"CLS".padEnd(8)} URL`,
    ),
    "─".repeat(95),
  ];

  for (const run of runs) {
    const id = run.id.slice(0, 8).padEnd(10);
    const date = DateTime.formatIso(DateTime.makeUnsafe(run.createdAt))
      .slice(0, 19)
      .replace("T", " ")
      .padEnd(20);
    const form = run.formFactor.padEnd(8);
    const perf = String(run.performanceScore ?? "N/A").padEnd(6);
    const a11y = String(run.accessibilityScore ?? "N/A").padEnd(6);
    const best = String(run.bestPracticesScore ?? "N/A").padEnd(6);
    const seo = String(run.seoScore ?? "N/A").padEnd(6);
    const lcp = (
      run.lcpMs !== null ? `${Math.round(run.lcpMs)} ms` : "N/A"
    ).padEnd(10);
    const cls = (run.cls !== null ? run.cls.toFixed(3) : "N/A").padEnd(8);
    lines.push(
      `${c.cyan(id)} ${date} ${form} ${perf} ${a11y} ${best} ${seo} ${lcp} ${cls} ${run.url}`,
    );
  }

  return lines.join("\n");
}
