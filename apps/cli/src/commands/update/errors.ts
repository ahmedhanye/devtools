import * as Schema from "effect/Schema";

/**
 * Tagged error raised when `devtools update` fails validation, download, verification, or swap.
 */
export class UpdateError extends Schema.TaggedError<UpdateError>()(
  "UpdateError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  // fallow-ignore-next-line unused-class-member -- Public error contract property consumed by CLI exit handling
  readonly exitCode = 1;
  /** Machine-readable error code (`"UPDATE_ERROR"`). */
  readonly code = "UPDATE_ERROR" as const;
  override readonly name = "UpdateError";

  constructor(message: string, options?: ErrorOptions) {
    super(
      options?.cause !== undefined
        ? { message, cause: options.cause }
        : { message },
    );
  }
}

/**
 * Tagged error raised when `devtools update` is cancelled by an abort signal or user interrupt.
 */
export class UpdateCancelledError extends Schema.TaggedError<UpdateCancelledError>()(
  "UpdateCancelledError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`130`) when cancellation terminates the command. */
  // fallow-ignore-next-line unused-class-member -- Public error contract property consumed by CLI exit handling
  readonly exitCode = 130;
  /** Machine-readable error code (`"UPDATE_CANCELLED"`). */
  readonly code = "UPDATE_CANCELLED" as const;
  override readonly name = "AbortError";

  constructor(message = "Update cancelled.", options?: ErrorOptions) {
    super(
      options?.cause !== undefined
        ? { message, cause: options.cause }
        : { message },
    );
  }
}
