import type {
  AuditJob,
  AuditSseProgressEvent,
  LighthouseProgressStage,
} from "@devtools/lighthouse/schemas";
import { useEffect, useState } from "react";

import {
  ACTIVE_PROGRESS_STAGE_ORDER,
  computeAuditProgressPercent,
} from "@/entities/lighthouse-run";

export type StepState = "done" | "active" | "pending";

export interface ElapsedClockOptions {
  /**
   * Injectable millisecond clock source (defaults to `Date.now`).
   */
  now?: () => number;
  /**
   * Polling interval in milliseconds (defaults to `100`).
   */
  intervalMs?: number;
}

export function useElapsedSeconds(
  frozen: boolean,
  options?: ElapsedClockOptions,
): string {
  const now = options?.now ?? Date.now;
  const intervalMs = options?.intervalMs ?? 100;
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (frozen) {
      return undefined;
    }
    const startMs = now();
    const timer = setInterval(() => {
      setElapsedMs(Math.max(0, now() - startMs));
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [frozen, intervalMs, now]);

  return `${(elapsedMs / 1000).toFixed(1)}s`;
}

export function toTraceStatus(
  state: StepState,
): "running" | "pending" | undefined {
  if (state === "active") {
    return "running";
  }
  return state === "pending" ? "pending" : undefined;
}

export function stageStepState(index: number, stageIdx: number): StepState {
  if (index < stageIdx) {
    return "done";
  }
  return index === stageIdx ? "active" : "pending";
}

export function resolveIterationState(
  runIndex: number,
  activeRunIdx: number,
  stageIdx: number,
  isCompleting: boolean,
): StepState {
  if (isCompleting || stageIdx >= 4 || runIndex < activeRunIdx) {
    return "done";
  }
  if (stageIdx >= 1 && stageIdx <= 3 && runIndex === activeRunIdx) {
    return "active";
  }
  return "pending";
}

export function resolveSubStageState(
  iterState: StepState,
  subStageIdx: number,
  stageIdx: number,
): StepState {
  if (iterState === "done") {
    return "done";
  }
  if (iterState === "active") {
    return stageStepState(subStageIdx, stageIdx);
  }
  return "pending";
}

export function resolveProgressEvent(
  latestProgress: AuditSseProgressEvent | null,
  activeJob: AuditJob | null,
): AuditSseProgressEvent | null {
  const polled = activeJob?.latestProgress ?? null;
  if (!latestProgress) {
    return polled;
  }
  if (!polled) {
    return latestProgress;
  }
  return new Date(polled.timestamp).getTime() >
    new Date(latestProgress.timestamp).getTime()
    ? polled
    : latestProgress;
}

export function formatProgressDescription(
  event: AuditSseProgressEvent | null,
): string {
  const baseMessage = event
    ? event.message
    : "Initializing isolated Lighthouse runner...";
  if (
    event?.runIndex === undefined ||
    event.totalRuns === undefined ||
    event.totalRuns <= 1 ||
    event.stage === "locating_browser" ||
    event.stage === "generating_report"
  ) {
    return baseMessage;
  }
  const iteration = Math.min(event.runIndex, event.totalRuns - 1) + 1;
  return `${baseMessage} (Iteration ${iteration} of ${event.totalRuns})`;
}

export function computeProgressMetrics(
  latestProgress: AuditSseProgressEvent | null,
  activeJob: AuditJob | null,
): { stageIdx: number; pct: number; description: string } {
  const event = resolveProgressEvent(latestProgress, activeJob);
  const currentStage: LighthouseProgressStage = event
    ? event.stage
    : "locating_browser";
  const stageIdx = Math.max(
    0,
    ACTIVE_PROGRESS_STAGE_ORDER.indexOf(currentStage),
  );
  const pct = computeAuditProgressPercent(
    currentStage,
    event?.runIndex,
    event?.totalRuns ?? activeJob?.runs,
  );

  return {
    stageIdx,
    pct,
    description: formatProgressDescription(event),
  };
}

export function parseTargetUrl(rawUrl: string): { host: string; path: string } {
  const parsed = new URL(rawUrl);
  const path =
    parsed.pathname === "/" && !parsed.search
      ? ""
      : `${parsed.pathname}${parsed.search}`;
  return { host: parsed.host, path };
}

export function resolveLiveJobDisplayMetrics(
  latestProgress: AuditSseProgressEvent | null,
  activeJob: AuditJob | null,
  isCompleting: boolean,
): {
  pct: number;
  stageIdx: number;
  totalRuns: number;
  activeRunIdx: number;
  description: string;
} {
  const event = resolveProgressEvent(latestProgress, activeJob);
  const metrics = computeProgressMetrics(latestProgress, activeJob);
  const totalRuns = Math.max(1, event?.totalRuns ?? activeJob?.runs ?? 1);
  const activeRunIdx = Math.max(
    0,
    Math.min(event?.runIndex ?? 0, totalRuns - 1),
  );
  return {
    pct: isCompleting ? 100 : metrics.pct,
    stageIdx: isCompleting
      ? ACTIVE_PROGRESS_STAGE_ORDER.length
      : metrics.stageIdx,
    totalRuns,
    activeRunIdx,
    description: metrics.description,
  };
}
