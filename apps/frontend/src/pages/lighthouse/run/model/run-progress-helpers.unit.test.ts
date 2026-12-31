import type {
  AuditJob,
  AuditSseProgressEvent,
} from "@devtools/lighthouse/schemas";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  computeProgressMetrics,
  formatProgressDescription,
  parseTargetUrl,
  resolveIterationState,
  resolveLiveJobDisplayMetrics,
  resolveProgressEvent,
  resolveSubStageState,
  stageStepState,
  toTraceStatus,
  useElapsedSeconds,
} from "./run-progress-helpers";

function makeProgress(
  overrides: Partial<AuditSseProgressEvent> = {},
): AuditSseProgressEvent {
  return {
    jobId: "job-1",
    status: "running",
    stage: "navigating",
    message: "Navigating",
    timestamp: "2026-11-22T10:00:05.000Z",
    runIndex: 1,
    totalRuns: 3,
    ...overrides,
  };
}

function makeJob(overrides: Partial<AuditJob> = {}): AuditJob {
  return {
    id: "job-1",
    url: "https://example.com/",
    formFactor: "desktop",
    throttlingMethod: "devtools",
    runs: 3,
    categories: ["performance"],
    status: "running",
    startedAt: "2026-11-22T10:00:00.000Z",
    completedAt: null,
    latestProgress: null,
    runId: null,
    error: null,
    ...overrides,
  };
}

describe("run-progress-helpers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("maps step states and trace statuses", () => {
    expect(toTraceStatus("active")).toBe("running");
    expect(toTraceStatus("pending")).toBe("pending");
    expect(toTraceStatus("done")).toBeUndefined();

    expect(stageStepState(0, 2)).toBe("done");
    expect(stageStepState(2, 2)).toBe("active");
    expect(stageStepState(3, 2)).toBe("pending");

    expect(resolveIterationState(0, 1, 2, true)).toBe("done");
    expect(resolveIterationState(0, 1, 4, false)).toBe("done");
    expect(resolveIterationState(0, 1, 2, false)).toBe("done");
    expect(resolveIterationState(1, 1, 2, false)).toBe("active");
    expect(resolveIterationState(2, 1, 2, false)).toBe("pending");

    expect(resolveSubStageState("done", 2, 1)).toBe("done");
    expect(resolveSubStageState("active", 1, 2)).toBe("done");
    expect(resolveSubStageState("active", 2, 2)).toBe("active");
    expect(resolveSubStageState("pending", 1, 2)).toBe("pending");
  });

  it("resolves newer progress event, descriptions, metrics, and display state", () => {
    const older = makeProgress({
      timestamp: "2026-11-22T10:00:01.000Z",
      message: "Older",
    });
    const newer = makeProgress({
      timestamp: "2026-11-22T10:00:10.000Z",
      message: "Newer",
    });

    expect(resolveProgressEvent(null, makeJob({ latestProgress: older }))).toBe(
      older,
    );
    expect(resolveProgressEvent(older, makeJob())).toBe(older);
    expect(
      resolveProgressEvent(older, makeJob({ latestProgress: newer })),
    ).toBe(newer);
    expect(
      resolveProgressEvent(newer, makeJob({ latestProgress: older })),
    ).toBe(newer);

    expect(formatProgressDescription(null)).toBe(
      "Initializing isolated Lighthouse runner...",
    );
    expect(formatProgressDescription(makeProgress({ totalRuns: 1 }))).toBe(
      "Navigating",
    );
    expect(
      formatProgressDescription(makeProgress({ stage: "locating_browser" })),
    ).toBe("Navigating");
    expect(
      formatProgressDescription(makeProgress({ runIndex: 5, totalRuns: 3 })),
    ).toBe("Navigating (Iteration 3 of 3)");

    const emptyMetrics = computeProgressMetrics(null, null);
    expect(emptyMetrics.stageIdx).toBe(0);
    expect(emptyMetrics.description).toBe(
      "Initializing isolated Lighthouse runner...",
    );

    const activeDisplay = resolveLiveJobDisplayMetrics(
      newer,
      makeJob({ latestProgress: older }),
      false,
    );
    expect(activeDisplay.totalRuns).toBe(3);
    expect(activeDisplay.activeRunIdx).toBe(1);

    const completingDisplay = resolveLiveJobDisplayMetrics(
      newer,
      makeJob(),
      true,
    );
    expect(completingDisplay.pct).toBe(100);
    expect(completingDisplay.stageIdx).toBeGreaterThan(activeDisplay.stageIdx);
  });

  it("parses target URLs into host and optional path/search", () => {
    expect(parseTargetUrl("https://shop.example.com/")).toEqual({
      host: "shop.example.com",
      path: "",
    });
    expect(parseTargetUrl("https://shop.example.com/cart?v=2")).toEqual({
      host: "shop.example.com",
      path: "/cart?v=2",
    });
    expect(() => parseTargetUrl("not-a-url")).toThrow(/Invalid URL/i);
  });

  it("ticks elapsed seconds with injected clock, stays frozen when requested, and supports default clock", () => {
    vi.useFakeTimers();
    let currentMs = 1000;
    const now = () => currentMs;

    const { result: ticking, unmount } = renderHook(() =>
      useElapsedSeconds(false, { now, intervalMs: 50 }),
    );
    expect(ticking.current).toBe("0.0s");

    act(() => {
      currentMs = 2350;
      vi.advanceTimersByTime(50);
    });
    expect(ticking.current).toBe("1.4s");
    unmount();

    const { result: frozen } = renderHook(() =>
      useElapsedSeconds(true, { now, intervalMs: 50 }),
    );
    act(() => {
      currentMs = 5000;
      vi.advanceTimersByTime(200);
    });
    expect(frozen.current).toBe("0.0s");

    // Omitted-argument default clock path
    const { result: defaultClock, unmount: unmountDefault } = renderHook(() =>
      useElapsedSeconds(false),
    );
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(defaultClock.current).toBe("0.2s");
    unmountDefault();
  });
});
