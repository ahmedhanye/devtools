import * as Schema from "effect/Schema";

/**
 * Canonical machine-readable error codes returned by the DevTools HTTP API.
 *
 * @remarks
 * Every non-2xx JSON response emitted by `@devtools/api` uses one of these
 * constant codes inside {@link ApiErrorResponse}.
 */
export const API_ERROR_CODES = {
  /** The client request payload, headers, or query parameters failed validation. */
  BAD_REQUEST: "BAD_REQUEST",
  /** Access to the requested resource is denied (e.g. cross-origin restriction). */
  FORBIDDEN: "FORBIDDEN",
  /** The requested API endpoint or domain resource does not exist. */
  NOT_FOUND: "NOT_FOUND",
  /** The request media format is unsupported (e.g. missing JSON content-type). */
  UNSUPPORTED_MEDIA_TYPE: "UNSUPPORTED_MEDIA_TYPE",
  /** Request conflicts with the current state of the resource (e.g. concurrent audit or ambiguous run ID). */
  CONFLICT: "CONFLICT",
  /** Request fields or query parameters failed schema validation. */
  VALIDATION_ERROR: "VALIDATION_ERROR",
  /** An unhandled exception occurred while processing the request. */
  INTERNAL_ERROR: "INTERNAL_ERROR",
  /** A required subsystem or backing dependency is temporarily unavailable. */
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
} as const;

/**
 * Union type of standard machine-readable API error code literals.
 */
export type ApiErrorCode =
  (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];

/**
 * Effect Schema validating structured HTTP error responses across API boundaries.
 *
 * @remarks
 * Enforces a top-level `{ error: { code, message, details? } }` envelope.
 * Decode with `STRICT_DECODE_OPTIONS` to reject unexpected properties.
 */
export const ApiErrorResponseSchema = Schema.Struct({
  error: Schema.Struct({
    /** Machine-readable error identifier (see {@link API_ERROR_CODES}). */
    code: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
    /** Human-readable diagnostic explanation of the failure. */
    message: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
    /** Optional structured diagnostic context or validation issue details. */
    details: Schema.optionalKey(Schema.Unknown),
  }),
});

/**
 * Structured error payload inferred from {@link ApiErrorResponseSchema}.
 */
export type ApiErrorResponse = typeof ApiErrorResponseSchema.Type;
