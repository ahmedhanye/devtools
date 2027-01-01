/**
 * Resolves a git base ref from an optional env or option value, trimming
 * surrounding whitespace and falling back to `origin/main` when empty.
 */
export function resolveBaseRef(
  rawBaseRef: string | undefined,
  fallback = "origin/main",
): string {
  const trimmed = rawBaseRef?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : fallback;
}
