import type {
  AttributedElement,
  ElementBoundingRect,
  RawLhrAuditItem,
} from "../contracts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * Converts a Lighthouse `[0, 1]` category score into a rounded `0-100` integer, preserving `null`.
 */
export function toPercentageScore(
  rawScore: number | null | undefined,
): number | null {
  if (!isFiniteNumber(rawScore)) {
    return null;
  }
  return Math.round(rawScore * 100);
}

/**
 * Extracts a finite numeric value from an audit item, returning `null` if unavailable or errored.
 */
export function toFiniteMetric(
  audit: RawLhrAuditItem | undefined,
): number | null {
  if (!audit || audit.scoreDisplayMode === "error") {
    return null;
  }
  return isFiniteNumber(audit.numericValue) ? audit.numericValue : null;
}

/**
 * Parses a raw `boundingRect` object into an {@link ElementBoundingRect} if all 6 coordinates are finite numbers.
 */
function parseBoundingRect(raw: unknown): ElementBoundingRect | null {
  if (!isRecord(raw)) {
    return null;
  }
  const { top, bottom, left, right, width, height } = raw;
  if (
    !isFiniteNumber(top) ||
    !isFiniteNumber(bottom) ||
    !isFiniteNumber(left) ||
    !isFiniteNumber(right) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height)
  ) {
    return null;
  }
  return { top, bottom, left, right, width, height };
}

/**
 * Parses a Lighthouse `Details.NodeValue` (`{ type: 'node', selector, ... }`) into an {@link AttributedElement}.
 */
export function parseNodeValue(raw: unknown): AttributedElement | null {
  if (
    !isRecord(raw) ||
    raw.type !== "node" ||
    typeof raw.selector !== "string"
  ) {
    return null;
  }
  return {
    selector: raw.selector,
    snippet: optionalString(raw.snippet),
    nodeLabel: optionalString(raw.nodeLabel),
    path: optionalString(raw.path),
    lhId: optionalString(raw.lhId),
    boundingRect: parseBoundingRect(raw.boundingRect),
  };
}

/**
 * Searches a `details.items` array for a direct `NodeValue` or a table row containing `{ node: NodeValue }`.
 */
export function findNodeInDetailsItems(
  items: unknown[],
): AttributedElement | null {
  for (const item of items) {
    const directNode = parseNodeValue(item);
    if (directNode) {
      return directNode;
    }
    if (isRecord(item)) {
      const nestedNode = parseNodeValue(item.node);
      if (nestedNode) {
        return nestedNode;
      }
    }
  }
  return null;
}
