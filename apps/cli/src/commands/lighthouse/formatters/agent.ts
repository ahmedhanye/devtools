import type {
  AttributedElement,
  LighthouseCategoryScores,
  LighthouseCoreWebVitals,
  LighthouseFormFactor,
  LighthouseRunRecord,
  LighthouseRunSummary,
  NormalizedLighthouseRun,
} from "@devtools/lighthouse/contracts";
import { EMPTY_LIGHTHOUSE_RUN_SUMMARY } from "@devtools/lighthouse/domain";

/**
 * ANSI escape code pattern used as a safety-net filter to guarantee zero terminal codes.
 */
const ANSI_REGEX =
  // oxlint-disable-next-line no-control-regex -- strip ANSI escape codes
  /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_REGEX, "");
}

function formatMs(val: number | null | undefined): string {
  if (val === null || val === undefined) return "N/A";
  return `${Math.round(val).toLocaleString("en-US")} ms`;
}

function formatFloat(val: number | null | undefined, digits = 3): string {
  if (val === null || val === undefined) return "N/A";
  return val.toFixed(digits);
}

const CWV_THRESHOLDS: Record<
  "lcp" | "cls" | "tbt" | "fcp" | "ttfb",
  readonly [goodMax: number, poorMax: number]
> = {
  lcp: [2500, 4000],
  cls: [0.1, 0.25],
  tbt: [200, 600],
  fcp: [1800, 3000],
  ttfb: [800, 1800],
};

function getCwvStatus(
  metric: "lcp" | "cls" | "tbt" | "fcp" | "ttfb",
  val: number | null | undefined,
): "GOOD" | "NEEDS IMPROVEMENT" | "POOR" | "N/A" {
  if (val === null || val === undefined) return "N/A";
  const [goodMax, poorMax] = CWV_THRESHOLDS[metric];
  if (val <= goodMax) return "GOOD";
  return val <= poorMax ? "NEEDS IMPROVEMENT" : "POOR";
}

function nonEmpty(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && value.length > 0
    ? value
    : null;
}

function extractFirstSentence(description: string): string | null {
  if (description.length === 0) return null;
  const firstPart = description.split(/\.\s+/)[0]?.trim();
  return nonEmpty(firstPart) ?? description;
}

interface AgentRunView {
  readonly url: string;
  readonly factor: LighthouseFormFactor;
  readonly scores: LighthouseCategoryScores;
  readonly metrics: LighthouseCoreWebVitals;
  readonly summary: LighthouseRunSummary;
}

function resolveAgentRunView(
  run: NormalizedLighthouseRun | LighthouseRunRecord,
  formFactor?: LighthouseFormFactor,
): AgentRunView {
  if ("summaryJson" in run) {
    return {
      url: run.url,
      factor: formFactor ?? run.formFactor,
      scores: {
        performanceScore: run.performanceScore,
        accessibilityScore: run.accessibilityScore,
        bestPracticesScore: run.bestPracticesScore,
        seoScore: run.seoScore,
      },
      metrics: {
        lcpMs: run.lcpMs,
        cls: run.cls,
        tbtMs: run.tbtMs,
        fcpMs: run.fcpMs,
        siMs: run.siMs,
        ttfbMs: run.ttfbMs,
      },
      summary: run.summaryJson ?? EMPTY_LIGHTHOUSE_RUN_SUMMARY,
    };
  }
  return {
    url: run.requestedUrl,
    factor: formFactor ?? "mobile",
    scores: run.scores,
    metrics: run.metrics,
    summary: run.summary,
  };
}

function formatElementDetailLines(element: AttributedElement): string[] {
  const lines: string[] = [];
  const snippet = nonEmpty(element.snippet);
  if (snippet !== null) {
    lines.push(`  - Snippet: \`${snippet}\``);
  }
  if (element.boundingRect) {
    const { width, height, left, top } = element.boundingRect;
    lines.push(`  - Rect: ${width}x${height} at (${left}, ${top})`);
  }
  return lines;
}

function buildCwvSection(
  metrics: LighthouseCoreWebVitals,
  summary: LighthouseRunSummary,
): string[] {
  const lcpSelector = nonEmpty(summary.lcpElement?.selector);
  const clsSelector = nonEmpty(summary.clsCulprits[0]?.element.selector);
  return [
    "## Core Web Vitals",
    "| Metric | Value | Target | Status | Note |",
    "| :--- | :--- | :--- | :--- | :--- |",
    `| LCP | ${formatMs(metrics.lcpMs)} | <= 2,500 ms | ${getCwvStatus("lcp", metrics.lcpMs)} | ${lcpSelector !== null ? `Element: ${lcpSelector}` : "-"} |`,
    `| CLS | ${formatFloat(metrics.cls)} | <= 0.100 | ${getCwvStatus("cls", metrics.cls)} | ${clsSelector !== null ? `Culprit: ${clsSelector}` : "-"} |`,
    `| TBT | ${formatMs(metrics.tbtMs)} | <= 200 ms | ${getCwvStatus("tbt", metrics.tbtMs)} | - |`,
    `| FCP | ${formatMs(metrics.fcpMs)} | <= 1,800 ms | ${getCwvStatus("fcp", metrics.fcpMs)} | - |`,
    `| TTFB | ${formatMs(metrics.ttfbMs)} | <= 800 ms | ${getCwvStatus("ttfb", metrics.ttfbMs)} | - |`,
    "",
  ];
}

function buildAttributionSection(summary: LighthouseRunSummary): string[] {
  if (summary.lcpElement === null && summary.clsCulprits.length === 0) {
    return [];
  }
  const lines = ["## High-Priority Element Attributions"];
  if (summary.lcpElement) {
    lines.push(`- **LCP Element**: \`${summary.lcpElement.selector}\``);
    lines.push(...formatElementDetailLines(summary.lcpElement));
    if (summary.lcpPhases) {
      const {
        timeToFirstByteMs,
        resourceLoadDelayMs,
        resourceLoadDurationMs,
        elementRenderDelayMs,
      } = summary.lcpPhases;
      lines.push(
        `  - Phases: TTFB: ${formatMs(timeToFirstByteMs)} | Load Delay: ${formatMs(resourceLoadDelayMs)} | Load Duration: ${formatMs(resourceLoadDurationMs)} | Render Delay: ${formatMs(elementRenderDelayMs)}`,
      );
    }
  }
  for (const culprit of summary.clsCulprits.slice(0, 3)) {
    lines.push(
      `- **CLS Culprit**: \`${culprit.element.selector}\` (Shift Score: ${culprit.score.toFixed(3)})`,
    );
    lines.push(...formatElementDetailLines(culprit.element));
    if (culprit.causes.length > 0) {
      lines.push(`  - Cause: ${culprit.causes.map((c) => c.cause).join("; ")}`);
    }
  }
  lines.push("");
  return lines;
}

function formatDiagnosticItem(
  index: number,
  title: string,
  id: string,
  suffix: string,
  description: string,
): string[] {
  const lines = [`${index}. **${title}** (\`${id}\`)${suffix}`];
  const sentence = extractFirstSentence(description);
  if (sentence !== null) {
    lines.push(`   - ${sentence}.`);
  }
  return lines;
}

function buildDiagnosticsSection(summary: LighthouseRunSummary): string[] {
  const sortedInsights = summary.insights.toSorted((a, b) => {
    const sumA = Object.values(a.metricSavings).reduce((x, y) => x + y, 0);
    const sumB = Object.values(b.metricSavings).reduce((x, y) => x + y, 0);
    return sumB - sumA;
  });
  if (sortedInsights.length === 0 && summary.failedAudits.length === 0) {
    return [];
  }
  const lines = ["## Prioritized Diagnostics & Action Items"];
  let itemIdx = 1;
  const entries = [
    ...sortedInsights.slice(0, 5).map((insight) => {
      const savings = nonEmpty(insight.displayValue);
      return {
        title: insight.title,
        id: insight.id,
        suffix: savings !== null ? ` (${savings})` : "",
        description: insight.description,
      };
    }),
    ...summary.failedAudits.slice(0, 3).map((audit) => {
      const category = nonEmpty(audit.category);
      return {
        title: audit.title,
        id: audit.id,
        suffix: category !== null ? ` [${category}]` : "",
        description: audit.description,
      };
    }),
  ];
  for (const entry of entries) {
    lines.push(
      ...formatDiagnosticItem(
        itemIdx++,
        entry.title,
        entry.id,
        entry.suffix,
        entry.description,
      ),
    );
  }
  lines.push("");
  return lines;
}

/**
 * Formats a Lighthouse audit run into an un-truncated, token-budgeted (~500 tokens)
 * Markdown document tailored specifically for AI coding agents.
 *
 * @param run - Normalized audit result or persisted database row.
 * @param formFactor - Emulation form factor (defaults to "mobile" if unspecified).
 * @returns Clean GitHub Flavored Markdown with zero ANSI escape codes.
 */
export function formatAgentMarkdown(
  run: NormalizedLighthouseRun | LighthouseRunRecord,
  formFactor?: LighthouseFormFactor,
): string {
  const { url, factor, scores, metrics, summary } = resolveAgentRunView(
    run,
    formFactor,
  );
  const md = [
    `# Lighthouse Audit: ${url} (${factor})`,
    `Scores: Performance: ${scores.performanceScore ?? "N/A"} | Accessibility: ${scores.accessibilityScore ?? "N/A"} | Best Practices: ${scores.bestPracticesScore ?? "N/A"} | SEO: ${scores.seoScore ?? "N/A"}`,
    "",
    ...buildCwvSection(metrics, summary),
    ...buildAttributionSection(summary),
    ...buildDiagnosticsSection(summary),
  ];
  return stripAnsi(md.join("\n"));
}
