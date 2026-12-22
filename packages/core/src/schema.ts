import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";

/**
 * Shared parse options enforcing strict excess-property rejection and full
 * multi-issue collection across all Effect v4 boundary decodes.
 */
export const STRICT_DECODE_OPTIONS = {
  onExcessProperty: "error",
  errors: "all",
} as const;

const ISO_DATETIME_UTC_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/;

function isValidUtcTime(hour: number, minute: number, second: number): boolean {
  return hour <= 23 && minute <= 59 && second <= 59;
}

function isValidUtcDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isValidUtcIsoDateTime(value: string): boolean {
  const match = ISO_DATETIME_UTC_RE.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  return (
    isValidUtcDate(year, month, day) && isValidUtcTime(hour, minute, second)
  );
}

/**
 * String-preserving RFC 3339 / ISO-8601 UTC datetime schema.
 *
 * @remarks
 * Unlike `Schema.DateTimeUtcFromString`, this keeps the decoded value as a
 * `string`, rejects date-only strings such as `"2026-09-30"`, and rejects
 * invalid calendar dates such as `"2026-02-30T12:00:00Z"`.
 */
export const IsoDateTimeStringSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      (value: string) =>
        isValidUtcIsoDateTime(value) ||
        "Expected an ISO-8601 UTC datetime string",
    ),
  ),
);

/**
 * Single formatted validation issue extracted from an Effect `SchemaError`.
 */
export interface FormattedSchemaIssue {
  readonly message: string;
  readonly path: ReadonlyArray<PropertyKey>;
}

/**
 * Zod v4 `.flatten()`-compatible error payload returned in HTTP `422` responses.
 */
export interface FlattenedSchemaError {
  readonly formErrors: string[];
  readonly fieldErrors: Record<string, string[]>;
}

const UNEXPECTED_KEY_MARKER = "\u0000unexpected-key\u0000";

const standardSchemaFormatter = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) =>
    issue._tag === "UnexpectedKey"
      ? UNEXPECTED_KEY_MARKER
      : SchemaIssue.defaultLeafHook(issue),
});

/**
 * Extracts flat `{ message, path }` validation issues from a `SchemaError`,
 * including the offending key name inside `UnexpectedKey` messages.
 *
 * @param error - Validation error emitted by `effect/Schema`.
 * @returns Ordered list of formatted issues preserving original paths.
 */
export function extractSchemaIssues(
  error: Schema.SchemaError,
): ReadonlyArray<FormattedSchemaIssue> {
  const { issues } = standardSchemaFormatter(error.issue);
  return issues.map((issue) => {
    const path = (issue.path ?? []).filter(
      (segment): segment is PropertyKey => typeof segment !== "object",
    );
    if (issue.message === UNEXPECTED_KEY_MARKER) {
      const key = path[path.length - 1];
      return {
        path,
        message: `Unexpected key "${String(key)}"`,
      };
    }
    return {
      path,
      message: issue.message,
    };
  });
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
      fieldErrors[key] = [issue.message];
    }
  }

  return { formErrors, fieldErrors };
}
