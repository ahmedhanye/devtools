import { describe, expect, it } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import { icons } from "lucide-react";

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

  it("resolves all 13 product docs routes and excludes internal or removed routes", () => {
    const expectedRoutes = [
      "/docs",
      "/docs/installation",
      "/docs/quickstart",
      "/docs/updating",
      "/docs/features/lighthouse",
      "/docs/features/lighthouse/performance-budgets",
      "/docs/features/lighthouse/multi-run-audits",
      "/docs/features/web-dashboard",
      "/docs/guides/output-formats",
      "/docs/guides/browser-management",
      "/docs/guides/troubleshooting",
      "/docs/reference/cli",
      "/docs/reference/configuration",
    ];

    for (const route of expectedRoutes) {
      expect(source.getPageByUrl(route)?.url).toBe(route);
    }

    const removedRoutes = [
      "/docs/reference/api",
      "/docs/concepts/daemon-and-security",
      "/docs/concepts/representative-runs-and-storage",
      "/docs/guides/agent-mode",
      "/docs/guides/lighthouse-auditing",
      "/docs/guides/performance-budgets",
      "/docs/guides/web-dashboard",
      "/docs/how-to/manage-database",
      "/docs/how-to/develop-frontend",
      "/docs/explanation/runtime-stack",
    ];

    for (const route of removedRoutes) {
      expect(source.getPageByUrl(route)).toBeUndefined();
    }
  });

  it("nests Lighthouse subpages under a clickable Lighthouse parent and renders icons on all sidebar pages", () => {
    const tree = source.pageTree;
    const lighthouseFolder = tree.children.find(
      (node) => node.type === "folder" && node.name === "Lighthouse",
    );
    expect(lighthouseFolder).toBeDefined();
    if (lighthouseFolder?.type !== "folder") {
      throw new Error("Expected Lighthouse folder in pageTree");
    }

    expect(lighthouseFolder.index?.url).toBe("/docs/features/lighthouse");
    const childUrls = lighthouseFolder.children
      .filter((child) => child.type === "page")
      .map((child) => child.url);
    expect(childUrls).toEqual([
      "/docs/features/lighthouse/performance-budgets",
      "/docs/features/lighthouse/multi-run-audits",
    ]);

    expect(lighthouseFolder.icon).toBeDefined();

    const docsDir = path.resolve(import.meta.dir, "../content/docs");
    const collectMdxFiles = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...collectMdxFiles(fullPath));
        } else if (entry.name.endsWith(".mdx")) {
          files.push(fullPath);
        }
      }
      return files;
    };

    const mdxFiles = collectMdxFiles(docsDir);
    expect(mdxFiles.length).toBeGreaterThan(0);
    expect(mdxFiles.length).toBe(source.getPages().length);
    for (const file of mdxFiles) {
      const raw = fs.readFileSync(file, "utf-8");
      const iconMatch = /^icon:\s*(.+)$/m.exec(raw);
      expect(iconMatch?.[1]).toBeDefined();
      const iconName = iconMatch?.[1]?.trim();
      expect(
        iconName !== undefined && iconName.length > 0 && iconName in icons,
      ).toBe(true);
    }
  });
});
