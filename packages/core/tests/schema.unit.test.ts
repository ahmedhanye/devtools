import { describe, expect, it } from "bun:test";
import * as Schema from "effect/Schema";
import {
  IsoDateTimeStringSchema,
  STRICT_DECODE_OPTIONS,
  extractSchemaIssues,
  flattenSchemaError,
} from "../src/schema";

describe("IsoDateTimeStringSchema", () => {
  const decode = Schema.decodeUnknownSync(
    IsoDateTimeStringSchema,
    STRICT_DECODE_OPTIONS,
  );

  it("accepts valid RFC 3339 UTC datetime strings with and without fractional seconds", () => {
    expect(decode("2026-09-30T12:00:00.000Z")).toBe("2026-09-30T12:00:00.000Z");
    expect(decode("2026-09-30T12:00:00Z")).toBe("2026-09-30T12:00:00Z");
    expect(decode("2024-02-29T23:59:59.123456Z")).toBe(
      "2024-02-29T23:59:59.123456Z",
    );
  });

  it("rejects date-only strings, offsets, out-of-range fields, and invalid calendar dates", () => {
    const expectedMessage = /Expected an ISO-8601 UTC datetime string/;
    expect(() => decode("not-a-timestamp")).toThrow(expectedMessage);
    expect(() => decode("2026-09-30")).toThrow(expectedMessage);
    expect(() => decode("2026-09-30T12:00:00+02:00")).toThrow(expectedMessage);
    expect(() => decode("2026-13-01T00:00:00Z")).toThrow(expectedMessage);
    expect(() => decode("2026-00-01T00:00:00Z")).toThrow(expectedMessage);
    expect(() => decode("2026-01-32T00:00:00Z")).toThrow(expectedMessage);
    expect(() => decode("2026-09-30T24:00:00Z")).toThrow(expectedMessage);
    expect(() => decode("2026-09-30T12:60:00Z")).toThrow(expectedMessage);
    expect(() => decode("2026-09-30T12:00:60Z")).toThrow(expectedMessage);
    expect(() => decode("2026-02-29T00:00:00Z")).toThrow(expectedMessage);
    expect(() => decode("2026-02-30T12:00:00Z")).toThrow(expectedMessage);
    expect(() => decode(123)).toThrow();
  });
});

describe("extractSchemaIssues and flattenSchemaError", () => {
  const SampleSchema = Schema.Struct({
    name: Schema.String.pipe(
      Schema.check(Schema.isMinLength(1, { message: "Name is required" })),
      Schema.check(
        Schema.isPattern(/^[a-z]+$/, { message: "Name must be lowercase" }),
      ),
    ),
    optionalTag: Schema.optionalKey(Schema.String),
  });

  it("includes offending key names for UnexpectedKey issues and rejects explicit undefined", () => {
    const excessResult = Schema.decodeUnknownResult(
      SampleSchema,
      STRICT_DECODE_OPTIONS,
    )({ name: "ok", extraKey: true });
    expect(excessResult._tag).toBe("Failure");
    if (excessResult._tag === "Failure") {
      expect(extractSchemaIssues(excessResult.failure)).toEqual([
        { path: ["extraKey"], message: 'Unexpected key "extraKey"' },
      ]);
      expect(flattenSchemaError(excessResult.failure)).toEqual({
        formErrors: [],
        fieldErrors: {
          extraKey: ['Unexpected key "extraKey"'],
        },
      });
    }

    const undefinedResult = Schema.decodeUnknownResult(
      SampleSchema,
      STRICT_DECODE_OPTIONS,
    )({ name: "ok", optionalTag: undefined });
    expect(undefinedResult._tag).toBe("Failure");
  });

  it("collects formErrors and groups multiple fieldErrors under the same key", () => {
    const rootResult = Schema.decodeUnknownResult(
      SampleSchema,
      STRICT_DECODE_OPTIONS,
    )("not-an-object");
    expect(rootResult._tag).toBe("Failure");
    if (rootResult._tag === "Failure") {
      const flattened = flattenSchemaError(rootResult.failure);
      expect(flattened.formErrors.length).toBeGreaterThan(0);
      expect(flattened.fieldErrors).toEqual({});
    }

    const multiFieldResult = Schema.decodeUnknownResult(
      SampleSchema,
      STRICT_DECODE_OPTIONS,
    )({ name: "" });
    expect(multiFieldResult._tag).toBe("Failure");
    if (multiFieldResult._tag === "Failure") {
      expect(flattenSchemaError(multiFieldResult.failure)).toEqual({
        formErrors: [],
        fieldErrors: {
          name: ["Name is required", "Name must be lowercase"],
        },
      });
    }
  });
});
