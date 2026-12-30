import * as Schema from "effect/Schema";

/**
 * Tagged error raised when `devtools update` fails validation, download, verification, or swap.
 */
export class UpdateError extends Schema.TaggedError<
  UpdateError,
  { readonly brand: unique symbol }
>()("UpdateError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"UPDATE_ERROR"`). */
  readonly code = "UPDATE_ERROR" as const;
}

/**
 * Tagged error raised when `devtools update` is cancelled by an abort signal or user interrupt.
 */
export class UpdateCancelledError extends Schema.TaggedError<
  UpdateCancelledError,
  { readonly brand: unique symbol }
>()("UpdateCancelledError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`130`) when cancellation terminates the command. */
  readonly exitCode = 130;
  /** Machine-readable error code (`"UPDATE_CANCELLED"`). */
  readonly code = "UPDATE_CANCELLED" as const;
  override readonly name = "AbortError";
}
