import type {
  LighthouseCategoryScores,
  LighthouseCoreWebVitals,
} from "@devtools/lighthouse/contracts";
import * as DateTime from "effect/DateTime";

import { type TerminalColors, getColors } from "../../../shared/terminal";

export type CwvMetricId = "lcp" | "cls" | "tbt" | "fcp" | "si" | "ttfb";

export interface CwvMetricSpec {
  readonly id: CwvMetricId;
  readonly summaryLabel: string;
  readonly diffLabel: string;
  readonly key: keyof LighthouseCoreWebVitals;
  readonly unit: string;
  readonly digits: number;
  readonly goodMax: number;
  readonly poorMax: number;
}

export const CWV_METRIC_SPECS: readonly CwvMetricSpec[] = [
  {
    id: "lcp",
    summaryLabel: "LCP (Largest Contentful Paint)",
    diffLabel: "LCP",
    key: "lcpMs",
    unit: "ms",
    digits: 0,
    goodMax: 2500,
    poorMax: 4000,
  },
  {
    id: "cls",
    summaryLabel: "CLS (Cumulative Layout Shift)",
    diffLabel: "CLS",
    key: "cls",
    unit: "",
    digits: 3,
    goodMax: 0.1,
    poorMax: 0.25,
  },
  {
    id: "tbt",
    summaryLabel: "TBT (Total Blocking Time)",
    diffLabel: "TBT",
    key: "tbtMs",
    unit: "ms",
    digits: 0,
    goodMax: 200,
    poorMax: 600,
  },
  {
    id: "fcp",
    summaryLabel: "FCP (First Contentful Paint)",
    diffLabel: "FCP",
    key: "fcpMs",
    unit: "ms",
    digits: 0,
    goodMax: 1800,
    poorMax: 3000,
  },
  {
    id: "si",
    summaryLabel: "Speed Index",
    diffLabel: "Speed Index",
    key: "siMs",
    unit: "ms",
    digits: 0,
    goodMax: 3400,
    poorMax: 5800,
  },
  {
    id: "ttfb",
    summaryLabel: "TTFB (Time to First Byte)",
    diffLabel: "TTFB",
    key: "ttfbMs",
    unit: "ms",
    digits: 0,
    goodMax: 800,
    poorMax: 1800,
  },
];

export interface ScoreCategorySpec {
  readonly label: string;
  readonly key: keyof LighthouseCategoryScores;
}

export const SCORE_CATEGORY_SPECS: readonly ScoreCategorySpec[] = [
  { label: "Performance", key: "performanceScore" },
  { label: "Accessibility", key: "accessibilityScore" },
  { label: "Best Practices", key: "bestPracticesScore" },
  { label: "SEO", key: "seoScore" },
];

export function formatTimestampUtc(date: Date): string {
  return DateTime.toDate(DateTime.makeUnsafe(date)).toLocaleString("en-US", {
    timeZone: "UTC",
  });
}

export function formatSignedNumber(
  value: number,
  digits: number,
  unit: string,
): string {
  const num =
    digits > 0
      ? value.toFixed(digits)
      : Math.round(value).toLocaleString("en-US");
  const signed = value > 0 ? `+${num}` : num;
  return unit ? `${signed} ${unit}` : signed;
}

export function formatScoreBadge(
  score: number | null,
  c: TerminalColors,
): string {
  if (score === null) return c.dim("N/A");
  const rounded = Math.round(score);
  if (rounded >= 90) return c.green(c.bold(String(rounded)));
  if (rounded >= 50) return c.yellow(c.bold(String(rounded)));
  return c.red(c.bold(String(rounded)));
}

export function formatScoreDelta(
  curr: number | null,
  prev: number | null | undefined,
  c: TerminalColors,
): string {
  if (curr === null || prev === null || prev === undefined) {
    return "";
  }
  const delta = Math.round(curr) - Math.round(prev);
  if (delta > 0) return c.green(`(+${delta})`);
  if (delta < 0) return c.red(`(${delta})`);
  return c.dim("(0)");
}

export function formatMetricDelta(
  curr: number | null,
  prev: number | null | undefined,
  unit = "ms",
  digits = 0,
  c: TerminalColors = getColors(),
): string {
  if (curr === null || prev === null || prev === undefined) {
    return "";
  }
  const delta = curr - prev;
  if (Math.abs(delta) < 0.0001) return c.dim("(0)");
  const formatted = `(${formatSignedNumber(delta, digits, unit)})`;
  return delta < 0 ? c.green(formatted) : c.red(formatted);
}

export function formatMetricValue(
  val: number | null | undefined,
  spec: Pick<CwvMetricSpec, "unit" | "digits">,
): string {
  if (val === null || val === undefined) return "N/A";
  if (spec.digits > 0) return val.toFixed(spec.digits);
  const rounded = Math.round(val).toLocaleString("en-US");
  return spec.unit ? `${rounded} ${spec.unit}` : rounded;
}

export function getRatingBadge(
  metric: CwvMetricId,
  val: number | null | undefined,
  c: TerminalColors,
): string {
  if (val === null || val === undefined) return c.dim("N/A".padEnd(20));
  const spec = CWV_METRIC_SPECS.find((entry) => entry.id === metric);
  if (!spec) return c.dim("N/A".padEnd(20));
  if (val <= spec.goodMax) return c.green("Good".padEnd(20));
  if (val <= spec.poorMax) return c.yellow("Needs Improvement".padEnd(20));
  return c.red("Poor".padEnd(20));
}

export function colorizeDelta(
  text: string,
  delta: number,
  higherIsBetter: boolean,
  c: TerminalColors,
): string {
  if (delta === 0) return c.dim(text);
  const improved = higherIsBetter ? delta > 0 : delta < 0;
  return improved ? c.green(text) : c.red(text);
}
