import type {
  LighthouseCategoryScores,
  LighthouseCoreWebVitals,
} from "@devtools/lighthouse/contracts";

import { type ColorOptions, getColors } from "../../shared/terminal";
import { InvalidBudgetRuleError } from "./errors";
import type {
  BudgetEvaluationResult,
  BudgetRule,
  BudgetRuleEvaluation,
  EvaluatedMetricKey,
  MetricPolarity,
} from "./types";

interface MetricMeta {
  key: EvaluatedMetricKey;
  label: string;
  polarity: MetricPolarity;
  unit: string;
}

const METRIC_MAP: Record<string, MetricMeta> = {
  performance: {
    key: "performanceScore",
    label: "Performance",
    polarity: "higher-is-better",
    unit: "",
  },
  perf: {
    key: "performanceScore",
    label: "Performance",
    polarity: "higher-is-better",
    unit: "",
  },
  accessibility: {
    key: "accessibilityScore",
    label: "Accessibility",
    polarity: "higher-is-better",
    unit: "",
  },
  a11y: {
    key: "accessibilityScore",
    label: "Accessibility",
    polarity: "higher-is-better",
    unit: "",
  },
  "best-practices": {
    key: "bestPracticesScore",
    label: "Best Practices",
    polarity: "higher-is-better",
    unit: "",
  },
  best_practices: {
    key: "bestPracticesScore",
    label: "Best Practices",
    polarity: "higher-is-better",
    unit: "",
  },
  bestpractices: {
    key: "bestPracticesScore",
    label: "Best Practices",
    polarity: "higher-is-better",
    unit: "",
  },
  best: {
    key: "bestPracticesScore",
    label: "Best Practices",
    polarity: "higher-is-better",
    unit: "",
  },
  seo: {
    key: "seoScore",
    label: "SEO",
    polarity: "higher-is-better",
    unit: "",
  },
  lcp: {
    key: "lcpMs",
    label: "LCP",
    polarity: "lower-is-better",
    unit: "ms",
  },
  lcp_ms: {
    key: "lcpMs",
    label: "LCP",
    polarity: "lower-is-better",
    unit: "ms",
  },
  lcpms: {
    key: "lcpMs",
    label: "LCP",
    polarity: "lower-is-better",
    unit: "ms",
  },
  cls: {
    key: "cls",
    label: "CLS",
    polarity: "lower-is-better",
    unit: "",
  },
  tbt: {
    key: "tbtMs",
    label: "TBT",
    polarity: "lower-is-better",
    unit: "ms",
  },
  tbt_ms: {
    key: "tbtMs",
    label: "TBT",
    polarity: "lower-is-better",
    unit: "ms",
  },
  tbtms: {
    key: "tbtMs",
    label: "TBT",
    polarity: "lower-is-better",
    unit: "ms",
  },
  fcp: {
    key: "fcpMs",
    label: "FCP",
    polarity: "lower-is-better",
    unit: "ms",
  },
  fcp_ms: {
    key: "fcpMs",
    label: "FCP",
    polarity: "lower-is-better",
    unit: "ms",
  },
  fcpms: {
    key: "fcpMs",
    label: "FCP",
    polarity: "lower-is-better",
    unit: "ms",
  },
  si: {
    key: "siMs",
    label: "Speed Index",
    polarity: "lower-is-better",
    unit: "ms",
  },
  si_ms: {
    key: "siMs",
    label: "Speed Index",
    polarity: "lower-is-better",
    unit: "ms",
  },
  sims: {
    key: "siMs",
    label: "Speed Index",
    polarity: "lower-is-better",
    unit: "ms",
  },
  "speed-index": {
    key: "siMs",
    label: "Speed Index",
    polarity: "lower-is-better",
    unit: "ms",
  },
  ttfb: {
    key: "ttfbMs",
    label: "TTFB",
    polarity: "lower-is-better",
    unit: "ms",
  },
  ttfb_ms: {
    key: "ttfbMs",
    label: "TTFB",
    polarity: "lower-is-better",
    unit: "ms",
  },
  ttfbms: {
    key: "ttfbMs",
    label: "TTFB",
    polarity: "lower-is-better",
    unit: "ms",
  },
};

function parseCategoryThreshold(token: string, threshold: number): number {
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
    throw new InvalidBudgetRuleError({
      message: `Invalid budget threshold in rule "${token}". Category score thresholds must be between 0 and 100.`,
    });
  }
  return threshold;
}

function parseBudgetToken(token: string): BudgetRule {
  // Single number shorthand: e.g. "80"
  if (/^\d+(?:\.\d+)?$/.test(token)) {
    return {
      key: "performanceScore",
      label: "Performance",
      threshold: parseCategoryThreshold(token, Number.parseFloat(token)),
      polarity: "higher-is-better",
    };
  }

  // Split on either ':' or '='
  const separatorIdx = token.search(/[:=]/);
  if (separatorIdx === -1) {
    throw new InvalidBudgetRuleError({
      message: `Invalid budget rule "${token}". Expected format: "<metric>:<threshold>" or "<metric>=<threshold>".`,
    });
  }

  const rawKey = token.slice(0, separatorIdx).trim().toLowerCase();
  const rawVal = token.slice(separatorIdx + 1).trim();
  const threshold = Number(rawVal);

  if (!rawKey || !rawVal || !Number.isFinite(threshold)) {
    throw new InvalidBudgetRuleError({
      message: `Invalid budget threshold in rule "${token}". Threshold must be a valid finite number.`,
    });
  }

  const meta = METRIC_MAP[rawKey];
  if (!meta) {
    throw new InvalidBudgetRuleError({
      message: `Unknown budget metric "${rawKey}" in rule "${token}". Supported: perf, a11y, best, seo, lcp, cls, tbt, fcp, si, ttfb.`,
    });
  }

  if (threshold < 0) {
    throw new InvalidBudgetRuleError({
      message: `Invalid budget threshold in rule "${token}". Threshold must be non-negative.`,
    });
  }

  return {
    key: meta.key,
    label: meta.label,
    threshold:
      meta.polarity === "higher-is-better"
        ? parseCategoryThreshold(token, threshold)
        : threshold,
    polarity: meta.polarity,
  };
}

/**
 * Parses `--fail-under` input rules into standardized {@link BudgetRule} objects.
 *
 * @param input - Single rule string, comma-separated rules, or array of rule strings.
 * @returns Parsed list of budget rules.
 * @throws {@link InvalidBudgetRuleError} When rule syntax is invalid, missing a separator, or specifies a non-numeric threshold.
 * @throws {@link InvalidBudgetRuleError} When an unrecognized metric identifier is supplied.
 */
export function parseBudgetRules(input?: string | string[]): BudgetRule[] {
  if (input === undefined || (typeof input === "string" && input.length === 0))
    return [];

  const rawList: string[] = Array.isArray(input) ? input : [input];
  const tokens: string[] = [];

  for (const item of rawList) {
    for (const sub of item.split(",")) {
      const trimmed = sub.trim();
      if (trimmed.length > 0) {
        tokens.push(trimmed);
      }
    }
  }

  return tokens.map(parseBudgetToken);
}

/**
 * Evaluates performance budget rules against category scores and Core Web Vitals.
 *
 * @param scores - Category scores from the audit run.
 * @param metrics - Core Web Vitals from the audit run.
 * @param rules - Parsed budget rules to evaluate.
 * @returns Result summary indicating pass/fail status and rule evaluations.
 */
export function evaluateBudgets(
  scores: LighthouseCategoryScores,
  metrics: LighthouseCoreWebVitals,
  rules: BudgetRule[],
): BudgetEvaluationResult {
  const evaluations: BudgetRuleEvaluation[] = [];
  const failures: BudgetRuleEvaluation[] = [];

  const metricValues = new Map<string, number | null>([
    ...Object.entries(scores),
    ...Object.entries(metrics),
  ]);

  for (const rule of rules) {
    const actual = metricValues.get(rule.key) ?? null;

    let passed = false;
    if (actual !== null) {
      if (rule.polarity === "higher-is-better") {
        passed = actual >= rule.threshold;
      } else {
        passed = actual <= rule.threshold;
      }
    }

    const evaluation: BudgetRuleEvaluation = {
      key: rule.key,
      label: rule.label,
      threshold: rule.threshold,
      actual,
      polarity: rule.polarity,
      passed,
    };

    evaluations.push(evaluation);
    if (!passed) {
      failures.push(evaluation);
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    evaluations,
  };
}

function formatBudgetItem(item: BudgetRuleEvaluation): {
  readonly label: string;
  readonly target: string;
  readonly actual: string;
  readonly status: "PASS" | "FAIL";
} {
  const operator = item.polarity === "higher-is-better" ? ">=" : "<=";
  return {
    label: item.label,
    target: `${operator} ${item.threshold}`,
    actual: item.actual !== null ? String(item.actual) : "null",
    status: item.passed ? "PASS" : "FAIL",
  };
}

/**
 * Formats a terminal-friendly table showing performance budget evaluation results.
 *
 * @param result - Budget evaluation result.
 * @returns Human-readable table string.
 */
export function formatBudgetEvaluationTerminal(
  result: BudgetEvaluationResult,
  options: ColorOptions = {},
): string {
  if (result.evaluations.length === 0) {
    return "";
  }

  const pc = getColors(options);
  const lines: string[] = [];
  lines.push(pc.bold("\nPerformance Budget Evaluation:"));
  lines.push("─".repeat(60));

  for (const item of result.evaluations) {
    const row = formatBudgetItem(item);
    const statusStr = item.passed ? pc.green(row.status) : pc.red(row.status);
    lines.push(
      `  ${row.label.padEnd(16)} ${row.target.padEnd(14)} ${`Actual: ${row.actual}`.padEnd(18)} [${statusStr}]`,
    );
  }

  lines.push("─".repeat(60));

  if (!result.passed) {
    lines.push(
      pc.red(
        pc.bold(
          `✖ Performance Budget Assertion Failed (${result.failures.length} rule${result.failures.length > 1 ? "s" : ""} failed)`,
        ),
      ),
    );
  } else {
    lines.push(
      pc.green(
        pc.bold(
          `✔ All performance budgets passed (${result.evaluations.length} evaluated)`,
        ),
      ),
    );
  }

  return lines.join("\n");
}

/**
 * Formats a clean, zero-ANSI Markdown table showing performance budget evaluation results.
 *
 * @param result - Budget evaluation result.
 * @returns Zero-ANSI GitHub Flavored Markdown table string.
 */
export function formatBudgetEvaluationMarkdown(
  result: BudgetEvaluationResult,
): string {
  if (result.evaluations.length === 0) {
    return "";
  }

  const lines: string[] = [];
  lines.push("| Metric | Target | Actual | Status |");
  lines.push("| :--- | :--- | :--- | :--- |");

  for (const item of result.evaluations) {
    const row = formatBudgetItem(item);
    lines.push(
      `| ${row.label} | ${row.target} | ${row.actual} | ${row.status} |`,
    );
  }

  lines.push("");
  if (!result.passed) {
    lines.push(
      `> ❌ **Performance Budget Failed**: ${result.failures.length} rule${result.failures.length > 1 ? "s" : ""} failed.`,
    );
  } else {
    lines.push(
      `> ✅ **Performance Budget Passed**: All ${result.evaluations.length} rule${result.evaluations.length > 1 ? "s" : ""} met.`,
    );
  }

  return lines.join("\n");
}
