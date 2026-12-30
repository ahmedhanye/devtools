import { describe, expect, it } from "bun:test";

import * as Schema from "effect/Schema";

import {
  type HealthResponse,
  HealthResponseSchema,
  type HealthStatus,
  HealthStatusSchema,
} from "../src/health";
import { STRICT_DECODE_OPTIONS } from "../src/schema";

const decodeHealthStatus = Schema.decodeUnknownSync(
  HealthStatusSchema,
  STRICT_DECODE_OPTIONS,
);
const decodeHealthResponse = Schema.decodeUnknownSync(
  HealthResponseSchema,
  STRICT_DECODE_OPTIONS,
);

describe("HealthStatusSchema", () => {
  it("accepts valid status values", () => {
    expect(decodeHealthStatus("ok")).toBe("ok");
    expect(decodeHealthStatus("degraded")).toBe("degraded");
    expect(decodeHealthStatus("error")).toBe("error");
  });

  it("rejects invalid status values", () => {
    expect(() => decodeHealthStatus("healthy")).toThrow();
    expect(() => decodeHealthStatus("down")).toThrow();
    expect(() => decodeHealthStatus("")).toThrow();
    expect(() => decodeHealthStatus(123)).toThrow();
  });
});

describe("HealthResponseSchema", () => {
  const validPayload: HealthResponse = {
    status: "ok",
    timestamp: "2026-09-30T12:00:00.000Z",
    uptime: 123.45,
    version: "0.1.0",
  };

  it("accepts valid health response payloads", () => {
    const parsed = decodeHealthResponse(validPayload);
    expect(parsed).toEqual(validPayload);

    const degradedPayload = {
      ...validPayload,
      status: "degraded" as HealthStatus,
    };
    expect(decodeHealthResponse(degradedPayload).status).toBe("degraded");

    const errorPayload = { ...validPayload, status: "error" as HealthStatus };
    expect(decodeHealthResponse(errorPayload).status).toBe("error");
  });

  it("rejects invalid timestamps", () => {
    expect(() =>
      decodeHealthResponse({
        ...validPayload,
        timestamp: "not-a-timestamp",
      }),
    ).toThrow();

    expect(() =>
      decodeHealthResponse({
        ...validPayload,
        timestamp: "2026-09-30",
      }),
    ).toThrow();
  });

  it("rejects negative and non-finite uptimes", () => {
    expect(() =>
      decodeHealthResponse({
        ...validPayload,
        uptime: -1,
      }),
    ).toThrow();
    expect(() =>
      decodeHealthResponse({
        ...validPayload,
        uptime: Number.NaN,
      }),
    ).toThrow();
    expect(() =>
      decodeHealthResponse({
        ...validPayload,
        uptime: Number.POSITIVE_INFINITY,
      }),
    ).toThrow();
  });

  it("accepts boundary uptime of 0", () => {
    const zeroUptime = { ...validPayload, uptime: 0 };
    expect(decodeHealthResponse(zeroUptime).uptime).toBe(0);
  });

  it("rejects empty version strings", () => {
    expect(() =>
      decodeHealthResponse({
        ...validPayload,
        version: "",
      }),
    ).toThrow();
  });

  it("rejects missing required fields", () => {
    const { status: _status, ...missingStatus } = validPayload;
    expect(() => decodeHealthResponse(missingStatus)).toThrow();

    const { timestamp: _timestamp, ...missingTimestamp } = validPayload;
    expect(() => decodeHealthResponse(missingTimestamp)).toThrow();

    const { uptime: _uptime, ...missingUptime } = validPayload;
    expect(() => decodeHealthResponse(missingUptime)).toThrow();

    const { version: _version, ...missingVersion } = validPayload;
    expect(() => decodeHealthResponse(missingVersion)).toThrow();
  });

  it("rejects unexpected extraneous keys due to strict validation", () => {
    expect(() =>
      decodeHealthResponse({
        ...validPayload,
        extraProperty: "unexpected",
      }),
    ).toThrow();
  });
});
