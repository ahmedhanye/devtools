import { describe, expect, it } from "bun:test";
import * as Core from "../src/index";

describe("@devtools/core exports", () => {
  it("exports all health contracts and schemas", () => {
    expect(Core.HealthStatusSchema).toBeDefined();
    expect(Core.HealthResponseSchema).toBeDefined();
  });

  it("exports all runtime configuration contracts and schemas", () => {
    expect(Core.RuntimeConfigSchema).toBeDefined();
    expect(Core.RuntimeConfigError).toBeDefined();
    expect(Core.formatRuntimeConfigError).toBeDefined();
    expect(Core.APP_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("exports all error contracts, schemas, and codes", () => {
    expect(Core.ApiErrorResponseSchema).toBeDefined();
    expect(Core.API_ERROR_CODES).toBeDefined();
  });

  it("exports shared Effect Schema helpers", () => {
    expect(Core.STRICT_DECODE_OPTIONS).toEqual({
      onExcessProperty: "error",
      errors: "all",
    });
    expect(Core.IsoDateTimeStringSchema).toBeDefined();
    expect(Core.extractSchemaIssues).toBeDefined();
    expect(Core.flattenSchemaError).toBeDefined();
  });
});
