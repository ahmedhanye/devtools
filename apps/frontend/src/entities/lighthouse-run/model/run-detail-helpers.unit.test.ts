import { describe, expect, it } from "vitest";

import {
  buildPhaseSegments,
  resolveReportIframeProps,
} from "./run-detail-helpers";

describe("run-detail-helpers", () => {
  it("builds normalized LCP phase segments with minimum bar width and clamped cursor", () => {
    const result = buildPhaseSegments({
      timeToFirstByteMs: 200,
      resourceLoadDelayMs: 0,
      resourceLoadDurationMs: 800,
      elementRenderDelayMs: null,
    });

    expect(result.totalMs).toBe(1000);
    expect(result.rects).toEqual([
      {
        key: "timeToFirstByteMs",
        x: 0,
        width: 20,
        fillClass: "fill-chart-1",
      },
      {
        key: "resourceLoadDurationMs",
        x: 20,
        width: 80,
        fillClass: "fill-chart-3",
      },
    ]);
  });

  it("uses totalMs=1 and empty rects when all phases are null or zero", () => {
    const result = buildPhaseSegments({
      timeToFirstByteMs: null,
      resourceLoadDelayMs: 0,
      resourceLoadDurationMs: null,
      elementRenderDelayMs: 0,
    });

    expect(result.totalMs).toBe(1);
    expect(result.rects).toEqual([]);
  });

  it("clamps trailing segment width when tiny segments push cursor past 100%", () => {
    const result = buildPhaseSegments({
      timeToFirstByteMs: 1,
      resourceLoadDelayMs: 1,
      resourceLoadDurationMs: 1,
      elementRenderDelayMs: 10_000,
    });

    const totalWidth = result.rects.reduce((sum, rect) => sum + rect.width, 0);
    expect(totalWidth).toBeLessThanOrEqual(100);
    expect(result.rects[0]?.width).toBe(2);
  });

  it("uses injected srcDoc when supplied and defaults to reportUrl otherwise", () => {
    expect(
      resolveReportIframeProps("/api/lighthouse/runs/r1/report", "<h1>OK</h1>"),
    ).toEqual({ srcDoc: "<h1>OK</h1>" });
    expect(resolveReportIframeProps("/api/lighthouse/runs/r1/report")).toEqual({
      src: "/api/lighthouse/runs/r1/report",
    });
  });
});
