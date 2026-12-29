import type { EnvMap } from "@devtools/core";
import { createObservabilityLayerFromEnv } from "@devtools/core/node";
import { BunServices } from "@effect/platform-bun";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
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
export class BrowserNotFoundError extends Schema.TaggedError<BrowserNotFoundError>()(
  "BrowserNotFoundError",
  {
    message: Schema.String,
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"BROWSER_NOT_FOUND"`). */
  readonly code = "BROWSER_NOT_FOUND" as const;
  override readonly name = "BrowserNotFoundError";

  /**
   * Creates a new {@link BrowserNotFoundError}.
   *
   * @param message - Optional custom error message. Defaults to {@link DEFAULT_BROWSER_NOT_FOUND_MESSAGE}.
   */
  constructor(message = DEFAULT_BROWSER_NOT_FOUND_MESSAGE) {
    super({ message });
  }
}

/**
 * Error thrown when an explicit browser path (`--chrome-path`, `DEVTOOLS_CHROME_PATH`,
 * or `CHROME_PATH`) is empty, missing on disk, non-executable, or fails verification.
 *
 * @remarks
 * Tier 1 explicit overrides halt immediately with this error rather than falling back
 * to Tier 2 system discovery so misconfigured paths surface deterministically.
 */
export class InvalidBrowserPathError extends Schema.TaggedError<InvalidBrowserPathError>()(
  "InvalidBrowserPathError",
  {
    path: Schema.String,
    reason: Schema.optionalKey(Schema.String),
    message: Schema.String,
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"INVALID_BROWSER_PATH"`). */
  readonly code = "INVALID_BROWSER_PATH" as const;
  override readonly name = "InvalidBrowserPathError";

  /**
   * Creates a new {@link InvalidBrowserPathError}.
   *
   * @param path - The invalid browser path string supplied by the caller.
   * @param reason - Optional diagnostic explanation of why verification failed.
   */
  constructor(path: string, reason?: string) {
    const detail = reason ? `: ${reason}` : "";
    const message = `Specified browser path is invalid or non-executable: "${path}"${detail}`;
    super(reason !== undefined ? { path, reason, message } : { path, message });
  }
}

/**
 * Browser lifecycle operation that can be cancelled via `AbortSignal` or Effect interruption.
 */
export type BrowserAbortOperation = "resolution" | "launch" | "installation";

/**
 * Tagged error raised when browser resolution, launch, or installation is aborted.
 */
export class BrowserAbortedError extends Schema.TaggedError<BrowserAbortedError>()(
  "BrowserAbortedError",
  {
    operation: Schema.Literals(["resolution", "launch", "installation"]),
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"BROWSER_ABORTED"`). */
  readonly code = "BROWSER_ABORTED" as const;
  override readonly name = "BrowserAbortedError";

  /**
   * Creates a new {@link BrowserAbortedError}.
   *
   * @param operation - Browser lifecycle operation that was aborted.
   * @param cause - Optional underlying abort reason.
   */
  constructor(operation: BrowserAbortOperation, cause?: unknown) {
    const message = `Browser ${operation} was aborted`;
    super(
      cause !== undefined
        ? { operation, message, cause }
        : { operation, message },
    );
  }
}

/**
 * Tagged error raised when attempting to install a managed browser on an unsupported platform.
 */
export class UnsupportedBrowserPlatformError extends Schema.TaggedError<UnsupportedBrowserPlatformError>()(
  "UnsupportedBrowserPlatformError",
  {
    message: Schema.String,
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"UNSUPPORTED_BROWSER_PLATFORM"`). */
  readonly code = "UNSUPPORTED_BROWSER_PLATFORM" as const;
  override readonly name = "UnsupportedBrowserPlatformError";

  /**
   * Creates a new {@link UnsupportedBrowserPlatformError}.
   *
   * @param message - Optional custom error message.
   */
  constructor(message = "Unsupported platform for browser installation") {
    super({ message });
  }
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
          new BrowserAbortedError(operation, signal.reason),
        );
      }
      const fiber = yield* Effect.acquireRelease(
        Effect.forkChild(effect),
        (child) => Fiber.interrupt(child),
      );
      const onAbort = (): void => {
        Effect.runFork(Fiber.interrupt(fiber));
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
      const exit = yield* Fiber.await(fiber);
      if (signal.aborted) {
        return yield* Effect.fail(
          new BrowserAbortedError(operation, signal.reason),
        );
      }
      return yield* exit;
    }),
  );
}

/**
 * Runs a browser Effect on `BunServices.layer` with opt-in stderr observability
 * and `AbortSignal` interruption mapped consistently to {@link BrowserAbortedError}.
 */
export async function runAbortableBrowserEffect<A, E>(
  operation: BrowserAbortOperation,
  effect: Effect.Effect<A, E, BunServices.BunServices>,
  signal?: AbortSignal,
  env?: EnvMap,
): Promise<A> {
  if (signal?.aborted) {
    throw new BrowserAbortedError(operation, signal.reason);
  }
  const exit = await Effect.runPromiseExit(
    effect.pipe(
      Effect.provide(BunServices.layer),
      Effect.provide(createObservabilityLayerFromEnv(env)),
    ),
    signal ? { signal } : undefined,
  );
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  if (signal?.aborted) {
    throw new BrowserAbortedError(operation, signal.reason);
  }
  throw Cause.squash(exit.cause);
}
