import type { MetadataRoute } from "next";

import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_THEME_DARK,
  SITE_TITLE,
  buildSiteUrl,
} from "@/lib/site-config";

export const dynamic = "force-static";

/**
 * Emits `/manifest.webmanifest` metadata for DevTools Documentation.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: SITE_TITLE,
    short_name: SITE_NAME,
    description: SITE_DESCRIPTION,
    start_url: "./",
    display: "standalone",
    background_color: SITE_THEME_DARK,
    theme_color: SITE_THEME_DARK,
    icons: [
      {
        src: buildSiteUrl("/web-app-manifest-192x192.png"),
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: buildSiteUrl("/web-app-manifest-512x512.png"),
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: buildSiteUrl("/icon0.svg"),
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
