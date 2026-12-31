import type { EnvMap } from "@devtools/core";
import { createObservabilityLayerFromEnv } from "@devtools/core/node";
import { BunServices } from "@effect/platform-bun";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

/**
 * Default remediation guidance message displayed when no Chromium-compatible
 * browser is found across any discovery tier.
 */
export const DEFAULT_BROWSER_NOT_FOUND_MESSAGE =
  'No Chromium-compatible browser found.\nRun "devtools browser install" to install Chrome for Testing,\nor pass "--chrome-path <path>" to specify an existing binary.';

/**
 * Terminal error thrown when all browser discovery tiers are exhausted without
 * finding a runnable Chromium-compatible executable.
 */
export class BrowserNotFoundError extends Schema.TaggedError<
  BrowserNotFoundError,
  { readonly brand: unique symbol }
>()("BrowserNotFoundError", {
  message: Schema.String,
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"BROWSER_NOT_FOUND"`). */
  readonly code = "BROWSER_NOT_FOUND" as const;
}

export function makeBrowserNotFoundError(
  message = DEFAULT_BROWSER_NOT_FOUND_MESSAGE,
): BrowserNotFoundError {
  return new BrowserNotFoundError({ message });
}

/**
 * Error thrown when an explicit browser path (`--chrome-path`, `DEVTOOLS_CHROME_PATH`,
 * or `CHROME_PATH`) is empty, missing on disk, non-executable, or fails verification.
 *
 * @remarks
 * Tier 1 explicit overrides halt immediately with this error rather than falling back
 * to Tier 2 system discovery so misconfigured paths surface deterministically.
 */
export class InvalidBrowserPathError extends Schema.TaggedError<
  InvalidBrowserPathError,
  { readonly brand: unique symbol }
>()("InvalidBrowserPathError", {
  path: Schema.String,
  reason: Schema.optionalKey(Schema.String),
  message: Schema.String,
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"INVALID_BROWSER_PATH"`). */
  readonly code = "INVALID_BROWSER_PATH" as const;
}

export function makeInvalidBrowserPathError(
  path: string,
  reason?: string,
): InvalidBrowserPathError {
  const detail = reason !== undefined && reason.length > 0 ? `: ${reason}` : "";
  const message = `Specified browser path is invalid or non-executable: "${path}"${detail}`;
  return new InvalidBrowserPathError(
    reason !== undefined ? { path, reason, message } : { path, message },
  );
}

/**
 * Browser lifecycle operation that can be cancelled via `AbortSignal` or Effect interruption.
 */
export type BrowserAbortOperation = "resolution" | "launch" | "installation";

/**
 * Tagged error raised when browser resolution, launch, or installation is aborted.
 */
export class BrowserAbortedError extends Schema.TaggedError<
  BrowserAbortedError,
  { readonly brand: unique symbol }
>()("BrowserAbortedError", {
  operation: Schema.Literals(["resolution", "launch", "installation"]),
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"BROWSER_ABORTED"`). */
  readonly code = "BROWSER_ABORTED" as const;
}

export function makeBrowserAbortedError(
  operation: BrowserAbortOperation,
  cause?: unknown,
): BrowserAbortedError {
  const message = `Browser ${operation} was aborted`;
  return new BrowserAbortedError(
    cause !== undefined
      ? { operation, message, cause }
      : { operation, message },
  );
}

/**
 * Tagged error raised when attempting to install a managed browser on an unsupported platform.
 */
export class UnsupportedBrowserPlatformError extends Schema.TaggedError<
  UnsupportedBrowserPlatformError,
  { readonly brand: unique symbol }
>()("UnsupportedBrowserPlatformError", {
  message: Schema.String,
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"UNSUPPORTED_BROWSER_PLATFORM"`). */
  readonly code = "UNSUPPORTED_BROWSER_PLATFORM" as const;
}

export function makeUnsupportedBrowserPlatformError(
  message = "Unsupported platform for browser installation",
): UnsupportedBrowserPlatformError {
  return new UnsupportedBrowserPlatformError({ message });
}

/**
 * Tagged error wrapping unexpected browser installation, launch, or probe failures.
 */
export class BrowserOperationError extends Schema.TaggedError<
  BrowserOperationError,
  { readonly brand: unique symbol }
>()("BrowserOperationError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"BROWSER_OPERATION_ERROR"`). */
  readonly code = "BROWSER_OPERATION_ERROR" as const;
}

export function toBrowserOperationError(err: unknown): BrowserOperationError {
  if (Schema.is(BrowserOperationError)(err)) {
    return err;
  }
  return new BrowserOperationError({
    message: err instanceof Error ? err.message : String(err),
    cause: err,
  });
}

/**
 * Binds an optional `AbortSignal` to an Effect's lifetime so aborting interrupts
 * the running fiber, runs scoped cleanup, detaches the abort listener, and fails
 * with {@link BrowserAbortedError}.
 */
export function withAbortSignal<A, E, R>(
  operation: BrowserAbortOperation,
  signal: AbortSignal | undefined,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | BrowserAbortedError, R> {
  if (!signal) {
    return effect;
  }
  return Effect.scoped(
    Effect.gen(function* () {
      if (signal.aborted) {
        return yield* Effect.fail(
          makeBrowserAbortedError(operation, signal.reason),
        );
      }
      const aborted = yield* Deferred.make<never, BrowserAbortedError>();
      const onAbort = (): void => {
        Deferred.doneUnsafe(
          aborted,
          Exit.fail(makeBrowserAbortedError(operation, signal.reason)),
        );
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          signal.addEventListener("abort", onAbort, { once: true });
        }),
        () =>
          Effect.sync(() => {
            signal.removeEventListener("abort", onAbort);
          }),
      );
      return yield* Effect.raceFirst(effect, Deferred.await(aborted));
    }),
  );
}

/**
 * Runs a browser Effect on `BunServices.layer` with opt-in stderr observability
 * and `AbortSignal` interruption mapped consistently to {@link BrowserAbortedError}.
 */
function isSignalAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

export async function runAbortableBrowserEffect<A, E>(
  operation: BrowserAbortOperation,
  effect: Effect.Effect<A, E, BunServices.BunServices>,
  signal?: AbortSignal,
  env?: EnvMap,
): Promise<A> {
  if (isSignalAborted(signal)) {
    throw makeBrowserAbortedError(operation, signal?.reason);
  }
  const runtimeLayer = Layer.mergeAll(
    BunServices.layer,
    createObservabilityLayerFromEnv(env),
  );
  const exit = await Effect.runPromiseExit(
    effect.pipe(Effect.provide(runtimeLayer)),
    signal ? { signal } : undefined,
  );
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  if (isSignalAborted(signal)) {
    throw makeBrowserAbortedError(operation, signal?.reason);
  }
  throw Cause.squash(exit.cause);
}
