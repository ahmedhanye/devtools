import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const encodePrettyJson = Schema.encodeUnknownResult(
  Schema.fromJsonString(Schema.Unknown, { space: 2 }),
);

/**
 * Formats data into a formatted JSON string for standard output.
 *
 * @param data - Any serializable data payload.
 * @returns 2-space indented JSON string.
 */
export function formatJson(data: unknown): string {
  const encoded = encodePrettyJson(data);
  if (Result.isFailure(encoded)) {
    throw encoded.failure;
  }
  return encoded.success;
}
