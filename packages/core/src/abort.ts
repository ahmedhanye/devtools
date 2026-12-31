/**
 * Creates a child `AbortController` linked to an optional parent `AbortSignal`.
 *
 * Callers must invoke `detach()` once the child operation settles to avoid
 * retaining a listener on a long-lived parent signal.
 */
export function createLinkedAbortController(parentSignal?: AbortSignal): {
  readonly controller: AbortController;
  readonly detach: () => void;
} {
  const controller = new AbortController();
  if (!parentSignal) {
    return { controller, detach: () => {} };
  }
  if (parentSignal.aborted) {
    controller.abort(parentSignal.reason);
    return { controller, detach: () => {} };
  }
  const onParentAbort = (): void => {
    controller.abort(parentSignal.reason);
  };
  parentSignal.addEventListener("abort", onParentAbort, { once: true });
  return {
    controller,
    detach: () => {
      parentSignal.removeEventListener("abort", onParentAbort);
    },
  };
}
