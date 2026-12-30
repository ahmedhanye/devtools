import { RootProvider } from "fumadocs-ui/provider/next";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";

import { buildSharedSocialImages } from "@/lib/seo";
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_THEME_DARK,
  SITE_THEME_LIGHT,
  SITE_TITLE,
  buildAssetPath,
  buildSiteUrl,
  resolveSiteUrl,
} from "@/lib/site-config";

import "./globals.css";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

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
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: SITE_THEME_LIGHT },
    { media: "(prefers-color-scheme: dark)", color: SITE_THEME_DARK },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="flex min-h-dvh flex-col font-sans antialiased">
        <RootProvider
          search={{
            options: {
              // oxlint-disable-next-line typescript/no-deprecated -- fumadocs static search options use deprecated type field until custom SearchDialog migration
              type: "static",
              api: buildAssetPath("/api/search"),
            },
          }}
        >
          {children}
        </RootProvider>
      </body>
    </html>
  );
}
