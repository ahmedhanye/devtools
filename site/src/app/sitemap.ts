import type { MetadataRoute } from "next";

import { buildSiteUrl } from "@/lib/site-config";
import { source } from "@/lib/source";

export const dynamic = "force-static";

/**
 * Generates `/sitemap.xml` entries for the landing page and all documentation pages.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const entries: MetadataRoute.Sitemap = [
    {
      url: buildSiteUrl("/"),
      changeFrequency: "weekly",
      priority: 1,
    },
  ];

  for (const page of source.getPages()) {
    entries.push({
      url: buildSiteUrl(`${page.url}/`),
      changeFrequency: "weekly",
      priority: page.slugs.length === 0 ? 0.9 : 0.8,
    });
  }

  return entries;
}
