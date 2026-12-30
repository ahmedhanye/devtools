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
  });

  it("exports DevTools brand geometry and palette helpers", () => {
    expect(Core.DEVTOOLS_LOGO_VIEW_BOX).toBe("0 0 24 24");
    expect(Core.getDevToolsLogoRects(Core.DEVTOOLS_LOGO_HEX_PALETTE)).toEqual([
      {
        key: "bevel",
        x: 0,
        y: 0,
        width: 24,
        height: 24,
        rx: 3,
        fill: "#b68a3e",
      },
      {
        key: "keycap",
        x: 0,
        y: 0,
        width: 24,
        height: 21,
        rx: 3,
        fill: "#e2b86b",
      },
    ]);
    expect(Core.getDevToolsLogoRects(Core.DEVTOOLS_LOGO_CSS_PALETTE)).toEqual([
      expect.objectContaining({
        key: "bevel",
        fill: "var(--brand-keycap-bevel)",
      }),
      expect.objectContaining({ key: "keycap", fill: "var(--brand-keycap)" }),
    ]);
  });

  it("createLinkedAbortController links optional parent signals, propagates reasons, and detaches cleanly", () => {
    const unlinked = Core.createLinkedAbortController();
    expect(unlinked.controller.signal.aborted).toBe(false);
    unlinked.detach();

    const preAborted = new AbortController();
    const preReason = new Error("already aborted");
    preAborted.abort(preReason);
    const linkedPre = Core.createLinkedAbortController(preAborted.signal);
    expect(linkedPre.controller.signal.aborted).toBe(true);
    expect(linkedPre.controller.signal.reason).toBe(preReason);
    linkedPre.detach();

    const parent = new AbortController();
    const linked = Core.createLinkedAbortController(parent.signal);
    const reason = new Error("parent aborted");
    parent.abort(reason);
    expect(linked.controller.signal.aborted).toBe(true);
    expect(linked.controller.signal.reason).toBe(reason);
    linked.detach();

    const detachedParent = new AbortController();
    const detachedChild = Core.createLinkedAbortController(
      detachedParent.signal,
    );
    detachedChild.detach();
    detachedParent.abort(new Error("after detach"));
    expect(detachedChild.controller.signal.aborted).toBe(false);
  });
});
