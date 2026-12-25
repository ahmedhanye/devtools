import type { LcpPhaseBreakdown } from "@devtools/lighthouse/schemas";

export interface PhaseDisplayItem {
  key: keyof LcpPhaseBreakdown;
  label: string;
  ms: number | null;
  dotClass: string;
  fillClass: string;
}

export interface PhaseSegmentRect {
  key: string;
  x: number;
  width: number;
  fillClass: string;
}

export function buildPhaseSegments(phases: LcpPhaseBreakdown): {
  items: readonly PhaseDisplayItem[];
  totalMs: number;
  rects: readonly PhaseSegmentRect[];
} {
  const items: PhaseDisplayItem[] = [
    {
      key: "timeToFirstByteMs",
      label: "Time to First Byte (TTFB)",
      ms: phases.timeToFirstByteMs,
      dotClass: "bg-chart-1",
      fillClass: "fill-chart-1",
    },
    {
      key: "resourceLoadDelayMs",
      label: "Resource Load Delay",
      ms: phases.resourceLoadDelayMs,
      dotClass: "bg-chart-2",
      fillClass: "fill-chart-2",
    },
    {
      key: "resourceLoadDurationMs",
      label: "Resource Load Duration",
      ms: phases.resourceLoadDurationMs,
      dotClass: "bg-chart-3",
      fillClass: "fill-chart-3",
    },
    {
      key: "elementRenderDelayMs",
      label: "Element Render Delay",
      ms: phases.elementRenderDelayMs,
      dotClass: "bg-chart-4",
      fillClass: "fill-chart-4",
    },
  ];

  const positiveTotal = items.reduce(
    (sum, item) => sum + (item.ms !== null && item.ms > 0 ? item.ms : 0),
    0,
  );
  const totalMs = positiveTotal > 0 ? positiveTotal : 1;

  let cursor = 0;
  const rects: PhaseSegmentRect[] = [];
  for (const item of items) {
    if (item.ms !== null && item.ms > 0) {
      const width = Math.max(2, (item.ms / totalMs) * 100);
      rects.push({
        key: item.key,
        x: cursor,
        width: Math.min(width, 100 - cursor),
        fillClass: item.fillClass,
      });
      cursor = Math.min(100, cursor + width);
    }
  }

  return { items, totalMs, rects };
}

/**
 * Resolves `<iframe>` source attributes for the sandboxed Lighthouse HTML report viewer.
 * Falls back to `reportUrl` when no inline `reportSrcDoc` override is supplied.
 */
export function resolveReportIframeProps(
  reportUrl: string,
  reportSrcDoc?: string,
): { src?: string; srcDoc?: string } {
  if (reportSrcDoc !== undefined) {
    return { srcDoc: reportSrcDoc };
  }
  return { src: reportUrl };
}
