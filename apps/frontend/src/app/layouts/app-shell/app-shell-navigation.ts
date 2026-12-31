import { Gauge, LayoutDashboard } from "lucide-react";
import type * as React from "react";

export interface ShellNavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const PLATFORM_NAV_ITEMS: readonly ShellNavItem[] = [
  {
    title: "Dashboard",
    href: "/",
    icon: LayoutDashboard,
  },
  {
    title: "Lighthouse",
    href: "/lighthouse",
    icon: Gauge,
  },
];

export interface BreadcrumbRouteSpec {
  parentLabel?: string;
  parentHref?: string;
  currentLabel: string;
}

export const BREADCRUMB_BY_ROUTE: Record<string, BreadcrumbRouteSpec> = {
  "/lighthouse": {
    parentLabel: "Lighthouse",
    currentLabel: "Audit History",
  },
  "/lighthouse/compare": {
    parentLabel: "Lighthouse",
    parentHref: "/lighthouse",
    currentLabel: "Compare Runs",
  },
  "/lighthouse/run": {
    parentLabel: "Lighthouse",
    parentHref: "/lighthouse",
    currentLabel: "Audit Run",
  },
};

export function isNavItemActive(
  pathname: string | null,
  href: string,
): boolean {
  if (pathname === null) {
    return false;
  }
  if (href === "/") {
    return pathname === "/";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function resolveBreadcrumbSpec(
  pathname: string | null,
): BreadcrumbRouteSpec {
  if (pathname === null || pathname.length === 0 || pathname === "/") {
    return { currentLabel: "Dashboard" };
  }
  const exact = BREADCRUMB_BY_ROUTE[pathname];
  if (exact) {
    return exact;
  }
  const segments = pathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1] ?? "Dashboard";
  const currentLabel = last.charAt(0).toUpperCase() + last.slice(1);
  if (segments.length <= 1) {
    return { currentLabel };
  }
  const parentSegment = segments[0] ?? "";
  return {
    parentLabel: parentSegment.charAt(0).toUpperCase() + parentSegment.slice(1),
    parentHref: `/${parentSegment}`,
    currentLabel,
  };
}
