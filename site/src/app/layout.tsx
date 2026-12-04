import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { RootProvider } from "fumadocs-ui/provider/next";
import { buildSharedSocialImages } from "@/lib/seo";
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_THEME_DARK,
  SITE_THEME_LIGHT,
  SITE_TITLE,
  buildSiteUrl,
  resolveSiteUrl,
} from "@/lib/site-config";
import "./globals.css";

const sharedImages = [...buildSharedSocialImages()];

export const metadata: Metadata = {
  metadataBase: new URL(`${resolveSiteUrl()}/`),
  applicationName: SITE_NAME,
  appleWebApp: {
    title: "devtools",
  },
  title: {
    template: `%s | ${SITE_TITLE}`,
    default: SITE_TITLE,
  },
  description: SITE_DESCRIPTION,
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: SITE_TITLE,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: buildSiteUrl("/"),
    images: sharedImages,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: sharedImages,
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: SITE_THEME_LIGHT },
    { media: "(prefers-color-scheme: dark)", color: SITE_THEME_DARK },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col font-sans antialiased">
        <RootProvider>{children}</RootProvider>
      </body>
    </html>
  );
}
