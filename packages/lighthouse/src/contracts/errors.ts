import * as Schema from "effect/Schema";

/**
 * Error thrown when caller-supplied Lighthouse audit options (`url`, `runs`, `formFactor`,
 * or `throttlingMethod`) are invalid.
 */
export class InvalidAuditOptionsError extends Schema.TaggedError<
  InvalidAuditOptionsError,
  { readonly brand: unique symbol }
>()("InvalidAuditOptionsError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"INVALID_AUDIT_OPTIONS"`). */
  readonly code = "INVALID_AUDIT_OPTIONS" as const;
}

/**
 * Error thrown when attempting to compute a representative run from an empty runs array.
 */
export class EmptyRunsError extends Schema.TaggedError<
  EmptyRunsError,
  { readonly brand: unique symbol }
>()("EmptyRunsError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"EMPTY_RUNS"`). */
  readonly code = "EMPTY_RUNS" as const;
}

/**
 * Error thrown inside the worker subprocess when Chromium resolution, Chrome launch,
 * or Lighthouse audit execution fails.
 */
export class WorkerExecutionError extends Schema.TaggedError<
  WorkerExecutionError,
  { readonly brand: unique symbol }
>()("WorkerExecutionError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"WORKER_EXECUTION_ERROR"`). */
  readonly code = "WORKER_EXECUTION_ERROR" as const;
}

/**
 * Error thrown when an audit run cannot be resolved by ID or when no runs exist.
 */
export class LighthouseRunNotFoundError extends Schema.TaggedError<
  LighthouseRunNotFoundError,
  { readonly brand: unique symbol }
>()("LighthouseRunNotFoundError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"LIGHTHOUSE_RUN_NOT_FOUND"`). */
  readonly code = "LIGHTHOUSE_RUN_NOT_FOUND" as const;
}

/**
 * Error thrown when a run ID prefix is ambiguous because it matches multiple historical records.
 */
export class AmbiguousRunIdError extends Schema.TaggedError<
  AmbiguousRunIdError,
  { readonly brand: unique symbol }
>()("AmbiguousRunIdError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"AMBIGUOUS_RUN_ID"`). */
  readonly code = "AMBIGUOUS_RUN_ID" as const;
}

/**
 * Error thrown when an active Lighthouse audit is cancelled via an `AbortSignal`.
 */
export class AuditCancelledError extends Schema.TaggedError<
  AuditCancelledError,
  { readonly brand: unique symbol }
>()("AuditCancelledError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
  /** Machine-readable error code (`"AUDIT_CANCELLED"`). */
  readonly code = "AUDIT_CANCELLED" as const;
}

/**
 * Typed wrapper for unexpected runtime, browser, or persistence errors inside Lighthouse Effects.
 */
export class LighthouseRuntimeError extends Schema.TaggedError<
  LighthouseRuntimeError,
  { readonly brand: unique symbol }
>()("LighthouseRuntimeError", {
  message: Schema.String,
  code: Schema.optionalKey(Schema.String),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Suggested CLI exit code (`1`) when this error terminates a command. */
  readonly exitCode = 1;
}

/**
 * Union of typed errors surfaced on Lighthouse Effect failure channels.
 */
export type LighthouseDomainError =
  | InvalidAuditOptionsError
  | EmptyRunsError
  | WorkerExecutionError
  | LighthouseRunNotFoundError
  | AmbiguousRunIdError
  | AuditCancelledError
  | LighthouseRuntimeError;

export function toLighthouseDomainError(err: unknown): LighthouseDomainError {
  if (
    Schema.is(InvalidAuditOptionsError)(err) ||
    Schema.is(EmptyRunsError)(err) ||
    Schema.is(WorkerExecutionError)(err) ||
    Schema.is(LighthouseRunNotFoundError)(err) ||
    Schema.is(AmbiguousRunIdError)(err) ||
    Schema.is(AuditCancelledError)(err) ||
    Schema.is(LighthouseRuntimeError)(err)
  ) {
    return err;
  }
  const maybeCode =
    typeof err === "object" && err !== null && "code" in err
      ? err.code
      : undefined;
  const code =
    typeof maybeCode === "string" && maybeCode.length > 0
      ? maybeCode
      : undefined;
  return new LighthouseRuntimeError({
    message: err instanceof Error ? err.message : String(err),
    ...(code !== undefined ? { code } : {}),
    cause: err,
  });
}
