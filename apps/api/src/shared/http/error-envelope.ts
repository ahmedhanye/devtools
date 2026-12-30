import {
  type ApiErrorResponse,
  ApiErrorResponseSchema,
  STRICT_DECODE_OPTIONS,
  extractSchemaIssues,
} from "@devtools/core";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

/**
 * HTTP error status codes emitted by structured JSON error responses.
 */
export type ApiErrorHttpStatus = 400 | 403 | 404 | 409 | 415 | 422 | 500 | 503;

/**
 * Flattened validation error payload returned in HTTP `422` `VALIDATION_ERROR` responses.
 */
export interface FlattenedSchemaError {
  readonly formErrors: string[];
  readonly fieldErrors: Record<string, string[]>;
}

/**
 * Flattens a `SchemaError` into `{ formErrors, fieldErrors }` matching the
 * HTTP `422` `VALIDATION_ERROR` envelope documented for `@devtools/api`.
 *
 * @param error - Validation error emitted by `effect/Schema`.
 * @returns Form-level and top-level field error message lists.
 */
export function flattenSchemaError(
  error: Schema.SchemaError,
): FlattenedSchemaError {
  const formErrors: string[] = [];
  const fieldErrors: Record<string, string[]> = {};

  for (const issue of extractSchemaIssues(error)) {
    const firstSegment = issue.path[0];
    if (firstSegment === undefined) {
      formErrors.push(issue.message);
      continue;
    }
    const key = String(firstSegment);
    const existing = Object.hasOwn(fieldErrors, key)
      ? fieldErrors[key]
      : undefined;
    if (existing) {
      existing.push(issue.message);
    } else {
      // Define via Object.defineProperty so "__proto__" creates an own enumerable key instead of invoking the prototype setter.
      Object.defineProperty(fieldErrors, key, {
        value: [issue.message],
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  return { formErrors, fieldErrors };
}

/**
 * Constructs and schema-validates a canonical {@link ApiErrorResponse} envelope.
 *
 * @param code - Machine-readable error code.
 * @param message - Human-readable diagnostic message.
 * @param details - Optional structured validation or diagnostic details.
 * @returns Validated {@link ApiErrorResponse} payload.
 */
export function formatError(
  code: string,
  message: string,
  details?: unknown,
): ApiErrorResponse {
  const result = Schema.decodeUnknownResult(
    ApiErrorResponseSchema,
    STRICT_DECODE_OPTIONS,
  )({
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  });
  if (result._tag === "Failure") {
    throw result.failure;
  }
  return result.success;
}

/**
 * Serializes a canonical {@link ApiErrorResponse} payload onto an Effect `HttpServerResponse`.
 */
export function jsonApiError(
  status: ApiErrorHttpStatus,
  code: string,
  message: string,
  details?: unknown,
): HttpServerResponse.HttpServerResponse {
  return HttpServerResponse.jsonUnsafe(formatError(code, message, details), {
    status,
  });
}
