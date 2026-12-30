import { GITHUB_REPO_URL } from "./landing/content";
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_OG_IMAGE_ALT,
  SITE_TITLE,
  buildSiteUrl,
} from "./site-config";

export const SHARED_OG_IMAGE_WIDTH = 1200;
export const SHARED_OG_IMAGE_HEIGHT = 630;

export interface SocialImageDescriptor {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
}

export interface DocsBreadcrumbAncestor {
  readonly title: string;
  readonly url: string;
}

export interface DocsJsonLdInput {
  readonly title: string;
  readonly description?: string;
  readonly url: string;
  readonly slugs: readonly string[];
  readonly resolveAncestorPage?: (
    prefixSlugs: readonly string[],
  ) => DocsBreadcrumbAncestor | null;
}

export interface JsonLdGraph {
  readonly "@context": "https://schema.org";
  readonly "@graph": readonly Record<string, unknown>[];
}

/**
 * Returns the shared Open Graph / Twitter image descriptor for the site.
 *
 * @param env - Optional environment variable map forwarded to `buildSiteUrl`.
 */
export function buildSharedSocialImages(
  env?: Record<string, string | undefined>,
): readonly SocialImageDescriptor[] {
  return [
    {
      url: buildSiteUrl("/opengraph-image", env),
      width: SHARED_OG_IMAGE_WIDTH,
      height: SHARED_OG_IMAGE_HEIGHT,
      alt: SITE_OG_IMAGE_ALT,
    },
  ];
}

/**
 * Builds `WebSite` and `SoftwareApplication` JSON-LD structured data for the landing page.
 *
 * @param env - Optional environment variable map forwarded to `buildSiteUrl`.
 */
export function buildLandingJsonLd(
  env?: Record<string, string | undefined>,
): JsonLdGraph {
  const rootUrl = buildSiteUrl("/", env);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        name: SITE_TITLE,
        url: rootUrl,
        description: SITE_DESCRIPTION,
      },
      {
        "@type": "SoftwareApplication",
        name: SITE_NAME,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Linux, macOS",
        url: rootUrl,
        description: SITE_DESCRIPTION,
        codeRepository: GITHUB_REPO_URL,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
      },
    ],
  };
}

/**
 * Builds `TechArticle` and `BreadcrumbList` JSON-LD structured data for a documentation page.
 *
 * @param input - Resolved documentation page metadata and route segments.
 * @param env - Optional environment variable map forwarded to `buildSiteUrl`.
 */
export function buildDocsJsonLd(
  input: DocsJsonLdInput,
  env?: Record<string, string | undefined>,
): JsonLdGraph {
  const pageUrl = buildSiteUrl(input.url, env);
  const breadcrumbItems: Record<string, unknown>[] = [
    {
      "@type": "ListItem",
      position: 1,
      name: "Home",
      item: buildSiteUrl("/", env),
    },
    {
      "@type": "ListItem",
      position: 2,
      name: "Documentation",
      item: buildSiteUrl("/docs", env),
    },
  ];

  for (let i = 0; i < input.slugs.length; i += 1) {
    const segment = input.slugs[i];
    if (segment === undefined || segment.length === 0) {
      continue;
    }
    const isLast = i === input.slugs.length - 1;
    if (isLast) {
      breadcrumbItems.push({
        "@type": "ListItem",
        position: breadcrumbItems.length + 1,
        name: input.title,
        item: pageUrl,
      });
      continue;
    }
    const prefixSlugs = input.slugs.slice(0, i + 1);
    const ancestor = input.resolveAncestorPage?.(prefixSlugs);
    if (!ancestor) {
      continue;
    }
    breadcrumbItems.push({
      "@type": "ListItem",
      position: breadcrumbItems.length + 1,
      name: ancestor.title,
      item: buildSiteUrl(ancestor.url, env),
    });
  }

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        headline: input.title,
        description: input.description ?? SITE_DESCRIPTION,
        url: pageUrl,
        isPartOf: {
          "@type": "WebSite",
          name: SITE_TITLE,
          url: buildSiteUrl("/", env),
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: breadcrumbItems,
      },
    ],
  };
}

/**
 * Serializes a JSON-LD object safely for inline `<script type="application/ld+json">` embedding.
 *
 * @param data - JSON-LD payload to serialize.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replaceAll("<", "\\u003c");
}
