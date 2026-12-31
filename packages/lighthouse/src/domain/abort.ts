import * as Effect from "effect/Effect";

import {
  AuditCancelledError,
  type LighthouseDomainError,
  toLighthouseDomainError,
} from "../contracts";

/**
 * Throws {@link AuditCancelledError} if the provided `AbortSignal` has already aborted.
 *
 * @param signal - Optional cancellation signal to inspect.
 * @param message - Optional diagnostic message overriding the default cancellation message.
 */
export function throwIfAborted(
  signal?: AbortSignal,
  message = "Lighthouse audit was cancelled",
): void {
  if (signal?.aborted === true) {
    throw new AuditCancelledError({
      message,
      ...(signal.reason !== undefined ? { cause: signal.reason } : {}),
    });
  }
}

/**
 * Effect-native guard that fails with {@link AuditCancelledError} when the provided
 * `AbortSignal` has already aborted.
 *
 * @param signal - Optional cancellation signal to inspect.
 * @param message - Optional diagnostic message overriding the default cancellation message.
 */
export function failIfAborted(
  signal?: AbortSignal,
  message = "Lighthouse audit was cancelled",
): Effect.Effect<void, AuditCancelledError> {
  if (signal?.aborted === true) {
    return Effect.fail(
      new AuditCancelledError({
        message,
        ...(signal.reason !== undefined ? { cause: signal.reason } : {}),
      }),
    );
  }
  return Effect.void;
}

/**
 * Runs an async step and guarantees {@link AuditCancelledError} takes precedence
 * whenever `signal` has aborted either before, during, or right after the call.
 */
export function runWithAbortCheck<A>(
  run: () => Promise<A>,
  signal?: AbortSignal,
): Effect.Effect<A, LighthouseDomainError> {
  return Effect.tryPromise({
    try: run,
    catch: toLighthouseDomainError,
  }).pipe(
    Effect.catch((err) =>
      failIfAborted(signal).pipe(Effect.andThen(Effect.fail(err))),
    ),
    Effect.tap(() => failIfAborted(signal)),
  );
}
