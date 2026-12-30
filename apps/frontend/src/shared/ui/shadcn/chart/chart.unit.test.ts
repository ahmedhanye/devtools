import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useChart } from "./chart";
import {
  formatTooltipValue,
  getPayloadConfigFromPayload,
  readStringField,
  resolveIndicatorColor,
  resolveItemLookupKey,
  resolvePayloadKey,
  resolveTooltipTitle,
  type ChartConfig,
} from "./chart-helpers";

const SAMPLE_CONFIG: ChartConfig = {
  perf: { label: "Performance", color: "#2563eb" },
  a11y: { label: "Accessibility", color: "#15803d" },
  seriesTitle: { label: "Custom Series", color: "#7c3aed" },
};

describe("chart-helpers", () => {
  it("normalizes payload keys with fallback", () => {
    expect(resolvePayloadKey("perf")).toBe("perf");
    expect(resolvePayloadKey(42)).toBe("42");
    expect(resolvePayloadKey(undefined)).toBe("value");
    expect(resolvePayloadKey({})).toBe("value");
  });

  it("reads string fields safely from objects only", () => {
    expect(readStringField({ fill: "#fff" }, "fill")).toBe("#fff");
    expect(readStringField({ fill: 123 }, "fill")).toBeUndefined();
    expect(readStringField(null, "fill")).toBeUndefined();
    expect(readStringField("raw", "fill")).toBeUndefined();
    expect(readStringField({}, "fill")).toBeUndefined();
  });

  it("resolves config from top-level, nested payload, or key fallback", () => {
    expect(
      getPayloadConfigFromPayload(SAMPLE_CONFIG, { key: "perf" }, "key"),
    ).toEqual(SAMPLE_CONFIG.perf);
    expect(
      getPayloadConfigFromPayload(
        SAMPLE_CONFIG,
        { payload: { key: "a11y" } },
        "key",
      ),
    ).toEqual(SAMPLE_CONFIG.a11y);
    expect(getPayloadConfigFromPayload(SAMPLE_CONFIG, {}, "perf")).toEqual(
      SAMPLE_CONFIG.perf,
    );
    expect(
      getPayloadConfigFromPayload(SAMPLE_CONFIG, { perf: "unknown" }, "perf"),
    ).toEqual(SAMPLE_CONFIG.perf);
  });

  it("resolves item lookup key, tooltip title, and indicator color precedence", () => {
    expect(resolveItemLookupKey("explicit", { name: "perf" })).toBe("explicit");
    expect(resolveItemLookupKey(undefined, { name: "perf" })).toBe("perf");
    expect(resolveItemLookupKey(undefined, { dataKey: "a11y" })).toBe("a11y");

    expect(resolveTooltipTitle(SAMPLE_CONFIG, { name: "perf" }, "perf")).toBe(
      "Performance",
    );
    expect(
      resolveTooltipTitle(SAMPLE_CONFIG, { name: "perf" }, "Unmapped"),
    ).toBe("Unmapped");
    expect(
      resolveTooltipTitle(
        SAMPLE_CONFIG,
        { dataKey: "seriesTitle", payload: {} },
        "ignored",
        "dataKey",
      ),
    ).toBe("Custom Series");
    expect(
      resolveTooltipTitle(SAMPLE_CONFIG, { dataKey: "a11y" }, undefined),
    ).toBe("Accessibility");

    expect(
      resolveIndicatorColor(
        "#000",
        { payload: { fill: "#111" }, color: "#222" },
        SAMPLE_CONFIG.perf,
      ),
    ).toBe("#000");
    expect(
      resolveIndicatorColor(
        undefined,
        { payload: { fill: "#111" }, color: "#222" },
        SAMPLE_CONFIG.perf,
      ),
    ).toBe("#111");
    expect(
      resolveIndicatorColor(undefined, { color: "#222" }, SAMPLE_CONFIG.perf),
    ).toBe("#222");
    expect(formatTooltipValue(12345)).toBe("12,345");
    expect(formatTooltipValue("98%")).toBe("98%");
    expect(resolveIndicatorColor(undefined, {}, SAMPLE_CONFIG.perf)).toBe(
      "#2563eb",
    );
  });
});

describe("useChart", () => {
  it("throws when called outside <ChartContainer />", () => {
    expect(() => renderHook(() => useChart())).toThrow(
      "useChart must be used within a <ChartContainer />",
    );
  });
});
