import type { MetadataRoute } from "next";

import { buildSiteUrl } from "@/lib/site-config";

export const dynamic = "force-static";

/**
 * Emits `/robots.txt` rules allowing public indexing while excluding internal API routes.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: "/api/",
    },
    sitemap: buildSiteUrl("/sitemap.xml"),
  };
}
