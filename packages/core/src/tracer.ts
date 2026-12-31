/**
 * Canonical `effect/Tracer` span namespace prefixes shared across backend packages.
 */
export const TRACER_SPAN_NAMESPACES = {
  browser: "devtools.browser",
  lighthouse: "devtools.lighthouse",
  db: "devtools.db",
} as const;

/**
 * Domain namespace key for {@link TRACER_SPAN_NAMESPACES}.
 */
export type TracerSpanNamespace = keyof typeof TRACER_SPAN_NAMESPACES;

/**
 * Formats a dot-separated `effect/Tracer` span name under a canonical backend namespace.
 *
 * @param namespace - Target backend domain namespace.
 * @param operation - Operation identifier within the namespace.
 * @returns Full span name such as `"devtools.browser.detect"`.
 */
export function formatSpanName(
  namespace: TracerSpanNamespace,
  operation: string,
): string {
  return `${TRACER_SPAN_NAMESPACES[namespace]}.${operation}`;
}
