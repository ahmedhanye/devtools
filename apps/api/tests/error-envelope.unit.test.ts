import { describe, expect, test } from "bun:test";

import { STRICT_DECODE_OPTIONS } from "@devtools/core";
import * as Schema from "effect/Schema";

import { flattenSchemaError } from "../src/shared/http";

describe("flattenSchemaError", () => {
  const SampleSchema = Schema.Struct({
    name: Schema.String.pipe(
      Schema.check(Schema.isMinLength(1, { message: "Name is required" })),
      Schema.check(
        Schema.isPattern(/^[a-z]+$/, { message: "Name must be lowercase" }),
      ),
    ),
    optionalTag: Schema.optionalKey(Schema.String),
  });

  test("maps UnexpectedKey issues into fieldErrors keyed by the offending property", () => {
    const excessResult = Schema.decodeUnknownResult(
      SampleSchema,
      STRICT_DECODE_OPTIONS,
    )({ name: "ok", extraKey: true });

    expect(excessResult._tag).toBe("Failure");
    if (excessResult._tag === "Failure") {
      expect(flattenSchemaError(excessResult.failure)).toEqual({
        formErrors: [],
        fieldErrors: {
          extraKey: ['Unexpected key "extraKey"'],
        },
      });
    }
  });

  test("collects root issues in formErrors and groups multiple issues under the same field key", () => {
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

  test("preserves __proto__ as an own enumerable fieldError key in JSON output", () => {
    const payload: unknown = JSON.parse('{"name":"ok","__proto__":{}}');
    const result = Schema.decodeUnknownResult(
      SampleSchema,
      STRICT_DECODE_OPTIONS,
    )(payload);

    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      const flattened = flattenSchemaError(result.failure);
      expect(Object.hasOwn(flattened.fieldErrors, "__proto__")).toBe(true);
      expect(
        Object.getOwnPropertyDescriptor(flattened.fieldErrors, "__proto__")
          ?.value,
      ).toEqual(['Unexpected key "__proto__"']);
      expect(Object.getPrototypeOf(flattened.fieldErrors)).toBe(
        Object.prototype,
      );
      expect(JSON.stringify(flattened)).toContain('"__proto__"');
    }
  });

  test("stores unexpected Object.prototype keys constructor and toString as own arrays without throwing", () => {
    const result = Schema.decodeUnknownResult(
      SampleSchema,
      STRICT_DECODE_OPTIONS,
    )({ name: "ok", constructor: "x", toString: "y" });

    expect(result._tag).toBe("Failure");
    if (result._tag === "Failure") {
      const flattened = flattenSchemaError(result.failure);
      expect(Object.hasOwn(flattened.fieldErrors, "constructor")).toBe(true);
      expect(Object.hasOwn(flattened.fieldErrors, "toString")).toBe(true);
      expect(
        Object.getOwnPropertyDescriptor(flattened.fieldErrors, "constructor")
          ?.value,
      ).toEqual(['Unexpected key "constructor"']);
      expect(
        Object.getOwnPropertyDescriptor(flattened.fieldErrors, "toString")
          ?.value,
      ).toEqual(['Unexpected key "toString"']);
    }
  });
});
