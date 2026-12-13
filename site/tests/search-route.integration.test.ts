import { describe, expect, it } from "bun:test";
import { GET, revalidate } from "../src/app/api/search/route";
import { parseMarkdownMetadata } from "../src/lib/docs-index";

describe("search api route seam", () => {
  it("exports static search index marked non-revalidating for static export", async () => {
    expect(revalidate).toBe(false);
    const response = await GET();

    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).toBeDefined();
    expect(typeof data).toBe("object");
    expect(data).not.toBeNull();
    expect(JSON.stringify(data)).toContain("/docs");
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
