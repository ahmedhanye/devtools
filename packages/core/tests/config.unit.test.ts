import { describe, expect, it } from "bun:test";

import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaIssue from "effect/SchemaIssue";

import {
  type RuntimeConfig,
  RuntimeConfigError,
  RuntimeConfigSchema,
  formatRuntimeConfigError,
  parsePortFromEnv,
} from "../src/config";
import { STRICT_DECODE_OPTIONS } from "../src/schema";

const decodeConfig = Schema.decodeUnknownSync(
  RuntimeConfigSchema,
  STRICT_DECODE_OPTIONS,
);
const decodeConfigResult = Schema.decodeUnknownResult(
  RuntimeConfigSchema,
  STRICT_DECODE_OPTIONS,
);

describe("RuntimeConfigSchema", () => {
  it("resolves default values when parsed with an empty object", () => {
    const config = decodeConfig({});
    expect(config).toEqual({
      host: "127.0.0.1",
      port: 4000,
    });
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(4000);
    expect(config.staticDir).toBeUndefined();
  });

  it("accepts valid explicit configurations", () => {
    const customConfig: RuntimeConfig = {
      host: "0.0.0.0",
      port: 8080,
      staticDir: "./public",
    };
    const parsed = decodeConfig(customConfig);
    expect(parsed).toEqual(customConfig);
  });

  it("accepts port boundaries at 0 and 65535", () => {
    expect(decodeConfig({ port: 0 }).port).toBe(0);
    expect(decodeConfig({ port: 65535 }).port).toBe(65535);
  });

  it("rejects port numbers outside valid 0-65535 range", () => {
    expect(() => decodeConfig({ port: -1 })).toThrow();
    expect(() => decodeConfig({ port: 65536 })).toThrow();
    expect(() => decodeConfig({ port: 100000 })).toThrow();
  });

  it("rejects non-integer and non-finite ports", () => {
    expect(() => decodeConfig({ port: 3000.5 })).toThrow();
    expect(() => decodeConfig({ port: Number.NaN })).toThrow();
    expect(() => decodeConfig({ port: Number.POSITIVE_INFINITY })).toThrow();
    expect(() => decodeConfig({ port: "4000" })).toThrow();
  });

  it("rejects empty, whitespace-only, or explicitly undefined optional fields", () => {
    expect(() => decodeConfig({ host: "" })).toThrow();
    expect(() => decodeConfig({ host: "   " })).toThrow();
    expect(() => decodeConfig({ staticDir: "" })).toThrow();
    expect(() => decodeConfig({ staticDir: "   " })).toThrow();
    expect(() => decodeConfig({ staticDir: undefined })).toThrow();
  });

  it("rejects unexpected extraneous keys due to strict validation", () => {
    expect(() =>
      decodeConfig({
        host: "127.0.0.1",
        port: 4000,
        extraParam: "forbidden",
      }),
    ).toThrow();
  });
});

describe("parsePortFromEnv", () => {
  it("returns undefined when portStr is undefined", () => {
    expect(parsePortFromEnv(undefined)).toBeUndefined();
    expect(parsePortFromEnv()).toBeUndefined();
  });

  it("parses valid integer strings", () => {
    expect(parsePortFromEnv("0")).toBe(0);
    expect(parsePortFromEnv("3000")).toBe(3000);
    expect(parsePortFromEnv("65535")).toBe(65535);
    expect(parsePortFromEnv("99999")).toBe(99999);
  });

  it("trims whitespace from port strings", () => {
    expect(parsePortFromEnv("  4000  ")).toBe(4000);
    expect(parsePortFromEnv("\t8080\n")).toBe(8080);
  });

  it("parses negative integer strings", () => {
    expect(parsePortFromEnv("-1")).toBe(-1);
    expect(parsePortFromEnv(" -500 ")).toBe(-500);
  });

  it("returns NaN for decimal, non-numeric, or mixed strings", () => {
    expect(parsePortFromEnv("3000.5")).toBeNaN();
    expect(parsePortFromEnv("abc")).toBeNaN();
    expect(parsePortFromEnv("4000abc")).toBeNaN();
    expect(parsePortFromEnv("12e3")).toBeNaN();
    expect(parsePortFromEnv("0x10")).toBeNaN();
  });

  it("returns NaN for empty or whitespace-only strings", () => {
    expect(parsePortFromEnv("")).toBeNaN();
    expect(parsePortFromEnv("   ")).toBeNaN();
  });
});

describe("formatRuntimeConfigError", () => {
  it("formats port override and PORT env errors clearly", () => {
    const portRes = decodeConfigResult({ port: -1 });
    expect(portRes._tag).toBe("Failure");
    if (portRes._tag === "Failure") {
      const overrideErr = formatRuntimeConfigError(portRes.failure, {
        portOverride: -1,
      });
      expect(overrideErr).toBeInstanceOf(RuntimeConfigError);
      expect(overrideErr._tag).toBe("RuntimeConfigError");
      expect(overrideErr.code).toBe("RUNTIME_CONFIG_ERROR");
      expect(overrideErr.name).toBe("RuntimeConfigError");
      expect(overrideErr.message).toBe(
        'Invalid port number "-1": must be an integer between 0 and 65535',
      );
      expect(overrideErr.cause).toBe(portRes.failure);

      const envErr = formatRuntimeConfigError(portRes.failure, {
        envPort: "4000abc",
      });
      expect(envErr.message).toBe(
        'Invalid environment variable PORT="4000abc": must be an integer between 0 and 65535',
      );
    }
  });

  it("formats host override and HOST env errors with explicit source labels", () => {
    const hostRes = decodeConfigResult({ host: "" });
    expect(hostRes._tag).toBe("Failure");
    if (hostRes._tag === "Failure") {
      const defaultHostErr = formatRuntimeConfigError(hostRes.failure, {
        hostOverride: "",
      });
      expect(defaultHostErr.message).toBe(
        'Invalid host "": must be a non-empty hostname or IP address',
      );

      const cliHostErr = formatRuntimeConfigError(hostRes.failure, {
        hostOverride: "",
        hostOptionLabel: "--host",
      });
      expect(cliHostErr.message).toBe(
        'Invalid --host "": must be a non-empty hostname or IP address',
      );

      const envHostErr = formatRuntimeConfigError(hostRes.failure, {
        envHost: "",
      });
      expect(envHostErr.message).toBe(
        'Invalid environment variable HOST="": must be a non-empty hostname or IP address',
      );
    }
  });

  it("falls back to first issue or fallback message for other schema errors", () => {
    const strictRes = decodeConfigResult({ extra: "nope" });
    expect(strictRes._tag).toBe("Failure");
    if (strictRes._tag === "Failure") {
      const strictErr = formatRuntimeConfigError(strictRes.failure);
      expect(strictErr).toBeInstanceOf(RuntimeConfigError);
      expect(strictErr.message).toContain("extra");
    }

    const emptyIssue = new SchemaIssue.Composite(
      SchemaAST.unknown,
      [] as unknown as readonly [SchemaIssue.Issue],
    );
    const emptyError = new Schema.SchemaError(emptyIssue);
    expect(
      formatRuntimeConfigError(emptyError, {
        fallbackMessage: "Custom fallback",
      }).message,
    ).toBe("Custom fallback");
    expect(formatRuntimeConfigError(emptyError).message).toBe(
      "Invalid runtime configuration",
    );
  });
});
