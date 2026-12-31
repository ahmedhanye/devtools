import { describe, expect, it } from "bun:test";

import {
  buildDocsJsonLd,
  buildLandingJsonLd,
  buildSharedSocialImages,
  serializeJsonLd,
} from "../src/lib/seo";
import {
  buildAssetPath,
  buildSiteUrl,
  resolveSiteBasePath,
  resolveSiteUrl,
} from "../src/lib/site-config";

describe("site URL config and SEO helpers", () => {
  it("resolves default site URL when env is omitted or blank and normalizes trailing slashes", () => {
    expect(resolveSiteUrl({})).toBe("https://ahmedhanye.github.io/devtools");
    expect(resolveSiteUrl({ NEXT_PUBLIC_SITE_URL: "   " })).toBe(
      "https://ahmedhanye.github.io/devtools",
    );
    expect(
      resolveSiteUrl({
        NEXT_PUBLIC_SITE_URL: "https://example.com/docs/// ",
      }),
    ).toBe("https://example.com/docs");
  });

  it("resolves basePath and asset paths for subpath and root deployments", () => {
    expect(resolveSiteBasePath({})).toBe("/devtools");
    expect(
      resolveSiteBasePath({ NEXT_PUBLIC_SITE_URL: "https://example.com/" }),
    ).toBe("");
    expect(buildAssetPath("/videos/lighthouse-web.mp4", {})).toBe(
      "/devtools/videos/lighthouse-web.mp4",
    );
    expect(
      buildAssetPath("videos/lighthouse-web.mp4", {
        NEXT_PUBLIC_SITE_URL: "https://example.com",
      }),
    ).toBe("/videos/lighthouse-web.mp4");
  });

  it("builds canonical site URLs for root and nested paths", () => {
    expect(buildSiteUrl("/", {})).toBe(
      "https://ahmedhanye.github.io/devtools/",
    );
    expect(buildSiteUrl("", {})).toBe("https://ahmedhanye.github.io/devtools/");
    expect(buildSiteUrl("/docs/quickstart", {})).toBe(
      "https://ahmedhanye.github.io/devtools/docs/quickstart",
    );
    expect(buildSiteUrl("sitemap.xml", {})).toBe(
      "https://ahmedhanye.github.io/devtools/sitemap.xml",
    );
  });

  it("builds shared 1200x630 Open Graph image descriptors", () => {
    const images = buildSharedSocialImages({});
    expect(images).toHaveLength(1);
    expect(images[0]?.url).toBe(
      "https://ahmedhanye.github.io/devtools/opengraph-image",
    );
    expect(images[0]?.width).toBe(1200);
    expect(images[0]?.height).toBe(630);
  });

  it("builds WebSite and SoftwareApplication JSON-LD for landing page", () => {
    const graph = buildLandingJsonLd({});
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

  it("builds TechArticle and BreadcrumbList JSON-LD while omitting folder-only segments", () => {
    const nested = buildDocsJsonLd(
      {
        title: "CLI Reference",
        description: "CLI flags",
        url: "/docs/reference/cli",
        slugs: ["reference", "cli"],
        resolveAncestorPage: (prefixSlugs) =>
          prefixSlugs.join("/") === "features/lighthouse"
            ? { title: "Lighthouse", url: "/docs/features/lighthouse" }
            : null,
      },
      {},
    );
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
      "CLI Reference",
    ]);
    expect(breadcrumb?.itemListElement.map((item) => item.position)).toEqual([
      1, 2, 3,
    ]);
    expect(breadcrumb?.itemListElement[2]?.item).toBe(
      "https://ahmedhanye.github.io/devtools/docs/reference/cli",
    );

    const withResolvedAncestor = buildDocsJsonLd(
      {
        title: "Performance Budgets",
        url: "/docs/features/lighthouse/performance-budgets",
        slugs: ["features", "lighthouse", "performance-budgets"],
        resolveAncestorPage: (prefixSlugs) =>
          prefixSlugs.join("/") === "features/lighthouse"
            ? { title: "Lighthouse", url: "/docs/features/lighthouse" }
            : null,
      },
      {},
    );
    const ancestorBreadcrumb = withResolvedAncestor["@graph"].find(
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
    expect(
      ancestorBreadcrumb?.itemListElement.map((item) => item.name),
    ).toEqual(["Home", "Documentation", "Lighthouse", "Performance Budgets"]);
    expect(
      ancestorBreadcrumb?.itemListElement.map((item) => item.position),
    ).toEqual([1, 2, 3, 4]);

    const rootDocs = buildDocsJsonLd(
      {
        title: "Documentation",
        description: "Docs home",
        url: "/docs",
        slugs: [],
      },
      {},
    );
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
