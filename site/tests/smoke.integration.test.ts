import { describe, expect, it } from "bun:test";
import { source } from "../src/lib/source";

describe("documentation source loader", () => {
  it("loads documentation pages conforming to page schema", () => {
    const pages = source.getPages();
    expect(Array.isArray(pages)).toBe(true);
    expect(pages.length).toBeGreaterThan(0);

    for (const page of pages) {
      expect(typeof page.url).toBe("string");
      expect(Array.isArray(page.slugs)).toBe(true);
      expect(page.data).toBeDefined();
    }
  });

  it("resolves pages by slug and by url through source query functions", () => {
    const pages = source.getPages();
    const samplePage = pages[0];
    expect(samplePage).toBeDefined();
    if (!samplePage) throw new Error("Expected at least one page in source");

    const bySlug = source.getPage(samplePage.slugs);
    expect(bySlug).toBeDefined();
    expect(bySlug?.url).toBe(samplePage.url);

    const byUrl = source.getPageByUrl(samplePage.url);
    expect(byUrl).toBeDefined();
    expect(byUrl?.url).toBe(samplePage.url);
  });

  it("returns undefined when querying non-existent page slugs", () => {
    const missing = source.getPage(["non-existent-page-slug-xyz"]);
    expect(missing).toBeUndefined();
  });

  it("builds pageTree navigation hierarchy with valid node contracts", () => {
    const tree = source.pageTree;
    expect(tree).toBeDefined();
    expect(Array.isArray(tree.children)).toBe(true);

    for (const node of tree.children) {
      expect(node.type).toBeDefined();
      if (node.type === "folder") {
        expect(Array.isArray(node.children)).toBe(true);
      }
    }
  });

  it("resolves all 15 v0.1.0 product docs routes and excludes contributor-only routes", () => {
    const expectedRoutes = [
      "/docs",
      "/docs/installation",
      "/docs/quickstart",
      "/docs/updating",
      "/docs/guides/lighthouse-auditing",
      "/docs/guides/performance-budgets",
      "/docs/guides/agent-mode",
      "/docs/guides/web-dashboard",
      "/docs/guides/browser-management",
      "/docs/guides/troubleshooting",
      "/docs/reference/cli",
      "/docs/reference/api",
      "/docs/reference/configuration",
      "/docs/concepts/daemon-and-security",
      "/docs/concepts/representative-runs-and-storage",
    ];

    for (const route of expectedRoutes) {
      expect(source.getPageByUrl(route)?.url).toBe(route);
    }

    expect(source.getPageByUrl("/docs/how-to/manage-database")).toBeUndefined();
    expect(
      source.getPageByUrl("/docs/how-to/develop-frontend"),
    ).toBeUndefined();
    expect(
      source.getPageByUrl("/docs/explanation/runtime-stack"),
    ).toBeUndefined();
  });
});
