import { describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

void mock.module("next/navigation", () => ({
  usePathname: () => "/docs",
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useParams: () => ({ slug: [] }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

void mock.module("next/font/google", () => ({
  Geist: () => ({ variable: "--font-geist-sans" }),
  Geist_Mono: () => ({ variable: "--font-geist-mono" }),
  JetBrains_Mono: () => ({ variable: "--font-jetbrains-mono" }),
}));

import { RootProvider } from "fumadocs-ui/provider/next";
import RootDocsLayout from "../src/app/docs/layout";
import HomePage, { metadata as homeMetadata } from "../src/app/page";
import DocsCatchAllPage, {
  generateMetadata as generateDocsMetadata,
} from "../src/app/docs/[[...slug]]/page";
import { source } from "../src/lib/source";
import robots from "../src/app/robots";
import sitemap from "../src/app/sitemap";
import manifest from "../src/app/manifest";
import OpenGraphImage, { size as ogSize } from "../src/app/opengraph-image";
import NotFound from "../src/app/not-found";

const {
  default: RootSiteLayout,
  metadata: rootMetadata,
  viewport: rootViewport,
} = await import("../src/app/layout");

describe("SEO routes, SVG icon, and 404 page", () => {
  it("provides RealFaviconGenerator icon assets matching the DevToolsBrandMark palette and glyph", () => {
    const appDir = path.join(import.meta.dir, "..", "src", "app");
    const publicDir = path.join(import.meta.dir, "..", "public");
    const svg = readFileSync(path.join(appDir, "icon0.svg"), "utf8");
    expect(svg).toContain("#b68a3e");
    expect(svg).toContain("#e2b86b");
    expect(svg).toContain("#14110b");
    expect(svg).toContain("M6 7.5L10.5 10.8L6 14.2M12.5 14.2H18");

    for (const filePath of [
      path.join(appDir, "icon1.png"),
      path.join(appDir, "favicon.ico"),
      path.join(appDir, "apple-icon.png"),
      path.join(publicDir, "web-app-manifest-192x192.png"),
      path.join(publicDir, "web-app-manifest-512x512.png"),
    ]) {
      expect(readFileSync(filePath).byteLength).toBeGreaterThan(0);
    }
  });

  it("generates robots.txt rules allowing root, disallowing /api/, and pointing to sitemap.xml", () => {
    const config = robots();
    expect(config.sitemap).toBe(
      "https://ahmedhanye.github.io/devtools/sitemap.xml",
    );
    const rules = Array.isArray(config.rules) ? config.rules : [config.rules];
    expect(rules[0]?.userAgent).toBe("*");
    expect(rules[0]?.allow).toBe("/");
    expect(rules[0]?.disallow).toBe("/api/");
  });

  it("generates sitemap entries for landing page and every documentation page", () => {
    const entries = sitemap();
    const urls = new Set(entries.map((entry) => entry.url));
    expect(urls.has("https://ahmedhanye.github.io/devtools/")).toBe(true);
    expect(urls.has("https://ahmedhanye.github.io/devtools/docs/")).toBe(true);

    const pages = source.getPages();
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) {
      expect(
        urls.has(`https://ahmedhanye.github.io/devtools${page.url}/`),
      ).toBe(true);
    }
  });

  it("generates web app manifest with brand theme and icon entries", () => {
    const data = manifest();
    expect(data.name).toBe("DevTools Documentation");
    expect(data.short_name).toBe("DevTools");
    expect(data.start_url).toBe("./");
    expect(data.display).toBe("standalone");
    expect(data.background_color).toBe("#0c0b0a");
    expect(data.theme_color).toBe("#0c0b0a");

    const icon192 = data.icons?.find((icon) =>
      icon.src.endsWith("/web-app-manifest-192x192.png"),
    );
    expect(icon192).toMatchObject({
      sizes: "192x192",
      type: "image/png",
      purpose: "maskable",
    });

    const icon512 = data.icons?.find((icon) =>
      icon.src.endsWith("/web-app-manifest-512x512.png"),
    );
    expect(icon512).toMatchObject({
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    });

    const iconSvg = data.icons?.find((icon) => icon.src.endsWith("/icon0.svg"));
    expect(iconSvg).toMatchObject({
      sizes: "any",
      type: "image/svg+xml",
    });
  });

  it("renders a 1200x630 PNG shared Open Graph image", async () => {
    expect(ogSize).toEqual({ width: 1200, height: 630 });
    const response = await OpenGraphImage();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    expect(Array.from(bytes.slice(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const view = new DataView(buffer);
    expect(view.getUint32(16, false)).toBe(1200);
    expect(view.getUint32(20, false)).toBe(630);
  });

  it("renders branded 404 page with navigation back to Home and Docs", () => {
    const html = renderToStaticMarkup(React.createElement(NotFound));
    expect(html).toContain("<main");
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/docs"');
  });

  it("configures root layout metadataBase, appleWebApp, social defaults, and light/dark viewport themeColor", () => {
    expect(rootMetadata.metadataBase?.toString()).toBe(
      "https://ahmedhanye.github.io/devtools/",
    );
    expect(rootMetadata.appleWebApp).toEqual({ title: "devtools" });
    expect(rootMetadata.openGraph).toBeDefined();
    expect(rootMetadata.twitter).toEqual(
      expect.objectContaining({ card: "summary_large_image" }),
    );
    const colors = Array.isArray(rootViewport.themeColor)
      ? rootViewport.themeColor.map((entry) => entry.color)
      : [rootViewport.themeColor];
    expect(colors).toContain("#faf8f4");
    expect(colors).toContain("#0c0b0a");
  });

  it("exports landing page metadata with canonical URL, social images, and JSON-LD", () => {
    expect(homeMetadata.alternates?.canonical).toBe(
      "https://ahmedhanye.github.io/devtools/",
    );
    expect(homeMetadata.openGraph?.images).toBeDefined();
    expect(homeMetadata.twitter).toEqual(
      expect.objectContaining({ card: "summary_large_image" }),
    );
    const html = renderToStaticMarkup(
      React.createElement(RootSiteLayout, null, React.createElement(HomePage)),
    );
    expect(html).toContain('type="application/ld+json"');
    expect(html).toContain("SoftwareApplication");
    expect(html).toContain("WebSite");
  });

  it("preserves shared OG/Twitter images, sets canonical, and emits JSON-LD on docs pages while marking missing pages noindex", async () => {
    const cliMeta = await generateDocsMetadata({
      params: Promise.resolve({ slug: ["reference", "cli"] }),
    });
    expect(cliMeta.alternates?.canonical).toBe(
      "https://ahmedhanye.github.io/devtools/docs/reference/cli/",
    );
    expect(cliMeta.openGraph).toEqual(
      expect.objectContaining({
        type: "article",
        url: "https://ahmedhanye.github.io/devtools/docs/reference/cli/",
      }),
    );
    expect(cliMeta.openGraph?.images).toBeDefined();
    expect(cliMeta.twitter).toEqual(
      expect.objectContaining({
        card: "summary_large_image",
      }),
    );

    const missingMeta = await generateDocsMetadata({
      params: Promise.resolve({ slug: ["non-existent-page-xyz"] }),
    });
    expect(missingMeta.title).toBe("Not Found");
    expect(missingMeta.robots).toEqual({ index: false, follow: false });

    const pageElement = await DocsCatchAllPage({
      params: Promise.resolve({ slug: ["reference", "cli"] }),
    });
    const html = renderToStaticMarkup(
      React.createElement(
        RootProvider,
        null,
        React.createElement(RootDocsLayout, null, pageElement),
      ),
    );
    expect(html).toContain('type="application/ld+json"');
    expect(html).toContain("TechArticle");
    expect(html).toContain("BreadcrumbList");
  });
});
