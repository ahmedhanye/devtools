import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { staticClient } from "fumadocs-core/search/client/orama-static";

import { GET, revalidate } from "../src/app/api/search/route";
import { parseMarkdownMetadata } from "../src/lib/docs-index";
import { buildAssetPath } from "../src/lib/site-config";

describe("search api route seam", () => {
  it("exports static search index searchable via Fumadocs staticClient", async () => {
    expect(revalidate).toBe(false);
    const response = await GET();

    expect(response.status).toBe(200);
    const payload = await response.text();
    const expectedSearchUrl = buildAssetPath("/api/search");
    expect(expectedSearchUrl).toBe("/devtools/api/search");

    const layoutSource = readFileSync(
      path.resolve(import.meta.dir, "../src/app/layout.tsx"),
      "utf8",
    );
    expect(layoutSource).toContain('type: "static"');
    expect(layoutSource).toContain('api: buildAssetPath("/api/search")');

    const requestedUrls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      requestedUrls.push(url);
      return new Response(payload, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      const client = staticClient({ from: expectedSearchUrl });
      const results = await client.search("installation");
      expect(requestedUrls).toEqual([expectedSearchUrl]);
      expect(results.some((entry) => entry.url === "/docs/installation")).toBe(
        true,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("parseMarkdownMetadata", () => {
  it("preserves body content when frontmatter is empty", () => {
    const raw = "---\n---\nGuide body content";
    const details = parseMarkdownMetadata(raw);
    expect(details.title).toBe("DevTools Documentation");
    expect(details.description).toBeUndefined();
    expect(details.content).toBe("Guide body content");
  });

  it("extracts title, description, and body when frontmatter is present", () => {
    const raw =
      "---\ntitle: 'Custom Guide'\ndescription: \"Helpful desc\"\n---\nCustom body";
    const details = parseMarkdownMetadata(raw);
    expect(details.title).toBe("Custom Guide");
    expect(details.description).toBe("Helpful desc");
    expect(details.content).toBe("Custom body");
  });

  it("falls back gracefully when frontmatter delimiters are missing", () => {
    const raw = "Plain document without frontmatter";
    const details = parseMarkdownMetadata(raw);
    expect(details.title).toBe("DevTools Documentation");
    expect(details.content).toBe("Plain document without frontmatter");
  });
});
