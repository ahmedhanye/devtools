import { describe, expect, it } from "bun:test";
import {
  DEFAULT_SITE_URL,
  buildSiteUrl,
  resolveSiteUrl,
} from "../src/lib/site-config";
import {
  SHARED_OG_IMAGE_HEIGHT,
  SHARED_OG_IMAGE_WIDTH,
  buildDocsJsonLd,
  buildLandingJsonLd,
  buildSharedSocialImages,
  serializeJsonLd,
} from "../src/lib/seo";

describe("site URL config and SEO helpers", () => {
  it("resolves default site URL when env is omitted or blank and normalizes trailing slashes", () => {
    expect(resolveSiteUrl()).toBe("https://ahmedhanye.github.io/devtools");
    expect(DEFAULT_SITE_URL).toBe("https://ahmedhanye.github.io/devtools");
    expect(resolveSiteUrl({ NEXT_PUBLIC_SITE_URL: "   " })).toBe(
      "https://ahmedhanye.github.io/devtools",
    );
    expect(
      resolveSiteUrl({
        NEXT_PUBLIC_SITE_URL: "https://example.com/docs/// ",
      }),
    ).toBe("https://example.com/docs");
  });

  it("builds canonical site URLs for root and nested paths", () => {
    expect(buildSiteUrl("/")).toBe("https://ahmedhanye.github.io/devtools/");
    expect(buildSiteUrl("")).toBe("https://ahmedhanye.github.io/devtools/");
    expect(buildSiteUrl("/docs/quickstart")).toBe(
      "https://ahmedhanye.github.io/devtools/docs/quickstart",
    );
    expect(buildSiteUrl("sitemap.xml")).toBe(
      "https://ahmedhanye.github.io/devtools/sitemap.xml",
    );
  });

  it("builds shared 1200x630 Open Graph image descriptors", () => {
    const images = buildSharedSocialImages();
    expect(images).toHaveLength(1);
    expect(images[0]?.url).toBe(
      "https://ahmedhanye.github.io/devtools/opengraph-image",
    );
    expect(images[0]?.width).toBe(SHARED_OG_IMAGE_WIDTH);
    expect(images[0]?.height).toBe(SHARED_OG_IMAGE_HEIGHT);
    expect(SHARED_OG_IMAGE_WIDTH).toBe(1200);
    expect(SHARED_OG_IMAGE_HEIGHT).toBe(630);
  });

  it("builds WebSite and SoftwareApplication JSON-LD for landing page", () => {
    const graph = buildLandingJsonLd();
    expect(graph["@context"]).toBe("https://schema.org");
    const items = graph["@graph"];
    expect(Array.isArray(items)).toBe(true);
    const types = items.map((entry) => entry["@type"]);
    expect(types).toContain("WebSite");
    expect(types).toContain("SoftwareApplication");

    const app = items.find((entry) => entry["@type"] === "SoftwareApplication");
    expect(app?.url).toBe("https://ahmedhanye.github.io/devtools/");
    expect(app?.applicationCategory).toBe("DeveloperApplication");
    expect(app?.codeRepository).toBe("https://github.com/AhmedHanye/devtools");
  });

  it("builds TechArticle and BreadcrumbList JSON-LD for nested and root docs pages", () => {
    const nested = buildDocsJsonLd({
      title: "CLI Reference",
      description: "CLI flags",
      url: "/docs/reference/cli",
      slugs: ["reference", "cli"],
    });
    expect(nested["@context"]).toBe("https://schema.org");
    const nestedTypes = nested["@graph"].map((entry) => entry["@type"]);
    expect(nestedTypes).toContain("TechArticle");
    expect(nestedTypes).toContain("BreadcrumbList");

    const breadcrumb = nested["@graph"].find(
      (entry) => entry["@type"] === "BreadcrumbList",
    ) as
      | {
          readonly itemListElement: readonly {
            readonly position: number;
            readonly name: string;
            readonly item: string;
          }[];
        }
      | undefined;
    expect(breadcrumb?.itemListElement.map((item) => item.name)).toEqual([
      "Home",
      "Documentation",
      "reference",
      "CLI Reference",
    ]);
    expect(breadcrumb?.itemListElement[3]?.item).toBe(
      "https://ahmedhanye.github.io/devtools/docs/reference/cli",
    );

    const rootDocs = buildDocsJsonLd({
      title: "Documentation",
      description: "Docs home",
      url: "/docs",
      slugs: [],
    });
    const rootBreadcrumb = rootDocs["@graph"].find(
      (entry) => entry["@type"] === "BreadcrumbList",
    ) as
      | {
          readonly itemListElement: readonly { readonly name: string }[];
        }
      | undefined;
    expect(rootBreadcrumb?.itemListElement.map((item) => item.name)).toEqual([
      "Home",
      "Documentation",
    ]);
  });

  it("escapes script-closing angle brackets when serializing JSON-LD", () => {
    const serialized = serializeJsonLd({ text: "</script>" });
    expect(serialized).not.toContain("<");
    expect(serialized).toContain("\\u003c/script>");
  });
});
