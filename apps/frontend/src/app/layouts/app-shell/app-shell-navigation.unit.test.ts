import { describe, expect, it } from "vitest";

import {
  BREADCRUMB_BY_ROUTE,
  PLATFORM_NAV_ITEMS,
  isNavItemActive,
  resolveBreadcrumbSpec,
} from "./app-shell-navigation";

describe("app-shell-navigation", () => {
  it("defines top-level platform nav items and exact route breadcrumbs", () => {
    expect(PLATFORM_NAV_ITEMS.map((item) => item.href)).toEqual([
      "/",
      "/lighthouse",
    ]);
    expect(BREADCRUMB_BY_ROUTE["/lighthouse"]?.currentLabel).toBe(
      "Audit History",
    );
  });

  it("matches active nav items strictly for root and by segment prefix otherwise", () => {
    expect(isNavItemActive(null, "/")).toBe(false);
    expect(isNavItemActive(null, "/lighthouse")).toBe(false);
    expect(isNavItemActive("/", "/")).toBe(true);
    expect(isNavItemActive("/lighthouse", "/")).toBe(false);
    expect(isNavItemActive("/lighthouse", "/lighthouse")).toBe(true);
    expect(isNavItemActive("/lighthouse/compare", "/lighthouse")).toBe(true);
    expect(isNavItemActive("/lighthouse-extra", "/lighthouse")).toBe(false);
  });

  it("resolves root, known, single-segment, and nested unknown breadcrumbs", () => {
    expect(resolveBreadcrumbSpec(null)).toEqual({ currentLabel: "Dashboard" });
    expect(resolveBreadcrumbSpec("")).toEqual({ currentLabel: "Dashboard" });
    expect(resolveBreadcrumbSpec("/")).toEqual({ currentLabel: "Dashboard" });
    expect(resolveBreadcrumbSpec("/lighthouse")).toEqual({
      parentLabel: "Lighthouse",
      currentLabel: "Audit History",
    });
    expect(resolveBreadcrumbSpec("/lighthouse/compare")).toEqual({
      parentLabel: "Lighthouse",
      parentHref: "/lighthouse",
      currentLabel: "Compare Runs",
    });
    expect(resolveBreadcrumbSpec("/lighthouse/run")).toEqual({
      parentLabel: "Lighthouse",
      parentHref: "/lighthouse",
      currentLabel: "Audit Run",
    });
    expect(resolveBreadcrumbSpec("/settings")).toEqual({
      currentLabel: "Settings",
    });
    expect(resolveBreadcrumbSpec("/tools/profiler")).toEqual({
      parentLabel: "Tools",
      parentHref: "/tools",
      currentLabel: "Profiler",
    });
    expect(resolveBreadcrumbSpec("///")).toEqual({
      currentLabel: "Dashboard",
    });
  });
});
