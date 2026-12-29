import * as Schema from "effect/Schema";

function taggedErrorProps(message: string, options?: ErrorOptions) {
  return options?.cause !== undefined
    ? { message, cause: options.cause }
    : { message };
}

/**
 * Error thrown when caller-supplied Lighthouse audit options (`url`, `runs`, `formFactor`,
 * or `throttlingMethod`) are invalid.
 */
export class InvalidAuditOptionsError extends Schema.TaggedError<InvalidAuditOptionsError>()(
  "InvalidAuditOptionsError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  // fallow-ignore-next-line unused-class-member -- Public error contract property consumed by CLI exit handling
  readonly exitCode = 1;
  /** Machine-readable error code (`"INVALID_AUDIT_OPTIONS"`). */
  readonly code = "INVALID_AUDIT_OPTIONS" as const;
  override readonly name = "InvalidAuditOptionsError";

  /**
   * Creates a new {@link InvalidAuditOptionsError}.
   *
   * @param message - Actionable diagnostic message explaining which option is invalid.
   * @param options - Optional native error options including error cause.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(taggedErrorProps(message, options));
  }
}

/**
 * Error thrown when attempting to compute a representative run from an empty runs array.
 */
export class EmptyRunsError extends Schema.TaggedError<EmptyRunsError>()(
  "EmptyRunsError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  // fallow-ignore-next-line unused-class-member -- Public error contract property consumed by CLI exit handling
  readonly exitCode = 1;
  /** Machine-readable error code (`"EMPTY_RUNS"`). */
  // fallow-ignore-next-line unused-class-member -- Public error contract code serialized into error envelopes
  readonly code = "EMPTY_RUNS" as const;
  override readonly name = "EmptyRunsError";

  /**
   * Creates a new {@link EmptyRunsError}.
   *
   * @param message - Diagnostic explanation of the empty runs input.
   * @param options - Optional native error options including error cause.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(taggedErrorProps(message, options));
  }
}

/**
 * Error thrown inside the worker subprocess when Chromium resolution, Chrome launch,
 * or Lighthouse audit execution fails.
 */
export class WorkerExecutionError extends Schema.TaggedError<WorkerExecutionError>()(
  "WorkerExecutionError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  // fallow-ignore-next-line unused-class-member -- Public error contract property consumed by CLI exit handling
  readonly exitCode = 1;
  /** Machine-readable error code (`"WORKER_EXECUTION_ERROR"`). */
  readonly code = "WORKER_EXECUTION_ERROR" as const;
  override readonly name = "WorkerExecutionError";

  /**
   * Creates a new {@link WorkerExecutionError}.
   *
   * @param message - Diagnostic explanation of the worker failure.
   * @param options - Optional native error options including error cause.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(taggedErrorProps(message, options));
  }
}

/**
 * Error thrown when an audit run cannot be resolved by ID or when no runs exist.
 */
export class LighthouseRunNotFoundError extends Schema.TaggedError<LighthouseRunNotFoundError>()(
  "LighthouseRunNotFoundError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  // fallow-ignore-next-line unused-class-member -- Public error contract property consumed by CLI exit handling
  readonly exitCode = 1;
  /** Machine-readable error code (`"LIGHTHOUSE_RUN_NOT_FOUND"`). */
  readonly code = "LIGHTHOUSE_RUN_NOT_FOUND" as const;
  override readonly name = "LighthouseRunNotFoundError";

  /**
   * Creates a new {@link LighthouseRunNotFoundError}.
   *
   * @param message - Diagnostic message explaining which ID or query resolved to no runs.
   * @param options - Optional native error options including error cause.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(taggedErrorProps(message, options));
  }
}

/**
 * Error thrown when a run ID prefix is ambiguous because it matches multiple historical records.
 */
export class AmbiguousRunIdError extends Schema.TaggedError<AmbiguousRunIdError>()(
  "AmbiguousRunIdError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  // fallow-ignore-next-line unused-class-member -- Public error contract property consumed by CLI exit handling
  readonly exitCode = 1;
  /** Machine-readable error code (`"AMBIGUOUS_RUN_ID"`). */
  // fallow-ignore-next-line unused-class-member -- Public error contract code serialized into error envelopes
  readonly code = "AMBIGUOUS_RUN_ID" as const;
  override readonly name = "AmbiguousRunIdError";

  /**
   * Creates a new {@link AmbiguousRunIdError}.
   *
   * @param message - Diagnostic message describing the prefix and candidate matches.
   * @param options - Optional native error options including error cause.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(taggedErrorProps(message, options));
  }
}

/**
 * Error thrown when an active Lighthouse audit is cancelled via an `AbortSignal`.
 */
export class AuditCancelledError extends Schema.TaggedError<AuditCancelledError>()(
  "AuditCancelledError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"AUDIT_CANCELLED"`). */
  readonly code = "AUDIT_CANCELLED" as const;
  override readonly name = "AuditCancelledError";

  /**
   * Creates a new {@link AuditCancelledError}.
   *
   * @param message - Diagnostic explanation of the cancellation.
   * @param options - Optional native error options including cancellation `cause`.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(taggedErrorProps(message, options));
  }
}
