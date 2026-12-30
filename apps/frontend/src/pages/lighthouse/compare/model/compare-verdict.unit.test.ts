import type {
  LighthouseDiffResponse,
  LighthouseInsightItem,
  LighthouseRunListItem,
} from "@devtools/lighthouse/schemas";
import { describe, expect, it } from "vitest";

import {
  buildCompareTrendData,
  buildImprovedVerdict,
  buildMixedVerdict,
  buildMsCwvMetric,
  buildRegressionVerdict,
  classifyPerfDelta,
  extractRunIdFromPayload,
  formatInsightDescription,
  formatPrimarySavings,
  formatSeriesDelta,
  formatSeriesValue,
  pickDisplayValue,
  pluralizeInsights,
  resolveInsightAuditRowData,
  summarizeDiffVerdict,
} from "./compare-verdict";

function makeRun(
  overrides: Partial<LighthouseRunListItem> = {},
): LighthouseRunListItem {
  return {
    id: "run-1",
    url: "https://example.com/",
    finalUrl: "https://example.com/",
    formFactor: "desktop",
    throttlingMethod: "devtools",
    performanceScore: 92,
    accessibilityScore: 98,
    bestPracticesScore: 100,
    seoScore: 96,
    lcpMs: 1850,
    siMs: 1200,
    fcpMs: 900,
    tbtMs: 120,
    ttfbMs: 220,
    durationMs: 3400,
    cls: 0.04,
    createdAt: "2026-11-22T10:00:00.000Z",
    hasHtmlReport: true,
    ...overrides,
  };
}

function makeInsight(
  overrides: Partial<LighthouseInsightItem> = {},
): LighthouseInsightItem {
  return {
    id: "insight-1",
    title: "LCP Breakdown",
    description: "Read [docs](https://example.com) and run `lh`.",
    score: 0.5,
    scoreDisplayMode: "metricSavings",
    displayValue: "240 ms",
    metricSavings: { LCP: 240 },
    replacesAudits: [],
    ...overrides,
  };
}

function makeDiff(
  overrides: Partial<LighthouseDiffResponse["deltas"]> = {},
): LighthouseDiffResponse {
  const baseline = makeRun({ id: "base", performanceScore: 80, lcpMs: 2400 });
  const comparison = makeRun({ id: "comp", performanceScore: 90, lcpMs: 1900 });
  return {
    baseline,
    comparison,
    deltas: {
      scores: {
        performanceScore: 0,
        accessibilityScore: 0,
        bestPracticesScore: 0,
        seoScore: 0,
      },
      metrics: {
        lcpMs: 0,
        siMs: 0,
        fcpMs: 0,
        tbtMs: 0,
        ttfbMs: 0,
        cls: 0,
      },
      insights: {
        resolved: [],
        regressed: [],
        clsCulpritDelta: 0,
      },
      ...overrides,
    },
  } as LighthouseDiffResponse;
}

describe("compare-verdict", () => {
  it("formats series values and deltas across CLS, timing, and score keys", () => {
    expect(formatSeriesValue("lcpMs", null)).toBe("—");
    expect(formatSeriesValue("cls", 0.0456)).toBe("0.046");
    expect(formatSeriesValue("lcpMs", 1850.4)).toBe("1850 ms");
    expect(formatSeriesValue("performanceScore", 92.2)).toBe("92");

    expect(formatSeriesDelta("lcpMs", null, 1000, false)).toBeNull();
    expect(formatSeriesDelta("lcpMs", 1000, 1000, false)).toEqual({
      text: "0",
      toneClass: "text-muted-foreground",
    });
    expect(formatSeriesDelta("cls", 0.05, 0.1, false)).toEqual({
      text: "-0.050",
      toneClass: "text-success-subtle-foreground",
    });
    expect(formatSeriesDelta("lcpMs", 2200, 1800, false)).toEqual({
      text: "+400 ms",
      toneClass: "text-destructive-subtle-foreground",
    });
    expect(formatSeriesDelta("performanceScore", 95, 90, true)).toEqual({
      text: "+5",
      toneClass: "text-success-subtle-foreground",
    });
    expect(formatSeriesDelta("performanceScore", 85, 90, true)).toEqual({
      text: "-5",
      toneClass: "text-destructive-subtle-foreground",
    });
  });

  it("extracts run IDs and builds trend data points", () => {
    expect(extractRunIdFromPayload([{ payload: { runId: "run-9" } }])).toBe(
      "run-9",
    );
    expect(extractRunIdFromPayload([{ payload: { runId: 123 } }])).toBeNull();
    expect(extractRunIdFromPayload("bad")).toBeNull();
    expect(extractRunIdFromPayload([])).toBeNull();

    const data = buildCompareTrendData([makeRun()], "UTC");
    expect(data).toHaveLength(1);
    expect(data[0]?.runId).toBe("run-1");
    expect(data[0]?.axisLabel).toBe("Nov 22, 10:00");
  });

  it("classifies perf delta and builds pluralized verdict copy", () => {
    expect(pluralizeInsights(1)).toBe("1 insight");
    expect(pluralizeInsights(3)).toBe("3 insights");
    expect(classifyPerfDelta(null)).toBe("flat");
    expect(classifyPerfDelta(0)).toBe("flat");
    expect(classifyPerfDelta(5)).toBe("improved");
    expect(classifyPerfDelta(-3)).toBe("regressed");

    expect(buildMixedVerdict(null, 1, 1).subline).toContain(
      "Some insights improved",
    );
    expect(buildMixedVerdict(4, 1, 2).headline).toBe(
      "Mixed changes: 1 resolved, 2 regressed",
    );
    expect(buildMixedVerdict(-6, 1, 0).headline).toBe(
      "Mixed changes: 1 insight resolved, Performance -6 pts",
    );

    expect(buildRegressionVerdict(-8, 2)).toEqual({
      tone: "destructive",
      headline: "Regression detected (Performance -8 pts)",
      subline: "Newly failing 2 insights compared to baseline.",
    });
    expect(buildRegressionVerdict(0, 0).headline).toBe("Regression detected");
    expect(buildRegressionVerdict(null, 0).subline).toBe(
      "Performance score dropped relative to baseline.",
    );

    expect(buildImprovedVerdict(10, -400, 2)).toEqual({
      tone: "success",
      headline: "Improved (Performance +10 pts) with 2 insights fixed",
      subline: "Zero new regressions introduced. LCP improved by 400 ms.",
    });
    expect(buildImprovedVerdict(null, 50, 1).subline).toBe(
      "Zero new regressions introduced.",
    );
  });

  it("summarizes neutral, improved, regression, and mixed diffs", () => {
    expect(summarizeDiffVerdict(makeDiff()).tone).toBe("neutral");
    expect(
      summarizeDiffVerdict(
        makeDiff({
          scores: {
            performanceScore: 10,
            accessibilityScore: 0,
            bestPracticesScore: 0,
            seoScore: 0,
          },
        }),
      ).tone,
    ).toBe("success");
    expect(
      summarizeDiffVerdict(
        makeDiff({
          scores: {
            performanceScore: -5,
            accessibilityScore: 0,
            bestPracticesScore: 0,
            seoScore: 0,
          },
        }),
      ).tone,
    ).toBe("destructive");
    expect(
      summarizeDiffVerdict(
        makeDiff({
          scores: {
            performanceScore: -5,
            accessibilityScore: 0,
            bestPracticesScore: 0,
            seoScore: 0,
          },
          insights: {
            resolved: [
              { id: "a", title: "A" },
            ] as LighthouseDiffResponse["deltas"]["insights"]["resolved"],
            regressed: [],
            clsCulpritDelta: 0,
          },
        }),
      ).tone,
    ).toBe("warning");
  });

  it("formats insight savings, descriptions, row data, and ms CWV metrics", () => {
    expect(formatPrimarySavings(undefined)).toBeNull();
    expect(formatPrimarySavings(makeInsight({ metricSavings: {} }))).toBeNull();
    expect(
      formatPrimarySavings(makeInsight({ metricSavings: { CLS: 0.123 } })),
    ).toBe("CLS 0.12");
    expect(
      formatPrimarySavings(makeInsight({ metricSavings: { LCP: 240.6 } })),
    ).toBe("LCP 241 ms");

    expect(
      formatInsightDescription("See [Guide](https://a.test) and `code`"),
    ).toBe("See Guide and code");
    expect(pickDisplayValue(undefined, "Fallback")).toBe("Fallback");
    expect(
      pickDisplayValue(makeInsight({ displayValue: "100 ms" }), "Fallback"),
    ).toBe("100 ms");

    const baseMap = new Map([["a", makeInsight({ displayValue: "300 ms" })]]);
    const compMap = new Map([["b", makeInsight({ displayValue: "180 ms" })]]);
    expect(
      resolveInsightAuditRowData("a", baseMap, compMap, "resolved"),
    ).toEqual({
      savings: "LCP 240 ms",
      beforeVal: "300 ms",
      afterVal: "Passed",
      description: "Read [docs](https://example.com) and run `lh`.",
    });
    expect(
      resolveInsightAuditRowData("b", baseMap, compMap, "regressed"),
    ).toEqual({
      savings: "LCP 240 ms",
      beforeVal: "Passed",
      afterVal: "180 ms",
      description: "Read [docs](https://example.com) and run `lh`.",
    });

    const diffWithMs = makeDiff({
      metrics: {
        lcpMs: -500.4,
        siMs: 0,
        fcpMs: 0,
        tbtMs: null,
        ttfbMs: 0,
        cls: 0,
      },
    });
    expect(buildMsCwvMetric("LCP", "lcpMs", diffWithMs)).toEqual({
      label: "LCP",
      a: "2.40 s",
      b: "1.90 s",
      delta: -500,
      unit: " ms",
    });
    expect(buildMsCwvMetric("TBT", "tbtMs", diffWithMs).delta).toBeNull();
  });
});
