import { ImageResponse } from "next/og";
import type { CSSProperties } from "react";

import { DevToolsLogoIcon } from "@/components/brand-mark";
import { SHARED_OG_IMAGE_HEIGHT, SHARED_OG_IMAGE_WIDTH } from "@/lib/seo";
import {
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_OG_IMAGE_ALT,
  SITE_THEME_DARK,
  resolveSiteUrl,
} from "@/lib/site-config";

export const dynamic = "force-static";
export const alt = SITE_OG_IMAGE_ALT;
export const size = {
  width: SHARED_OG_IMAGE_WIDTH,
  height: SHARED_OG_IMAGE_HEIGHT,
};
export const contentType = "image/png";

const CONTAINER_STYLE: CSSProperties = {
  width: "100%",
  height: "100%",
  display: "flex",
  flexDirection: "column",
  justifyContent: "space-between",
  padding: "72px 84px",
  backgroundColor: SITE_THEME_DARK,
  backgroundImage:
    "radial-gradient(circle at 85% 15%, rgba(226, 184, 107, 0.16), transparent 52%)",
  color: "#ededeb",
  fontFamily: "sans-serif",
};

const HEADER_ROW_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "20px",
};

const WORDMARK_STYLE: CSSProperties = {
  fontSize: "34px",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  color: "#ededeb",
};

const BODY_BLOCK_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "20px",
  maxWidth: "960px",
};

const TITLE_STYLE: CSSProperties = {
  fontSize: "60px",
  fontWeight: 700,
  lineHeight: 1.1,
  letterSpacing: "-0.03em",
  color: "#faf8f4",
};

const DESC_STYLE: CSSProperties = {
  fontSize: "28px",
  lineHeight: 1.4,
  color: "#a19d96",
};

const FOOTER_ROW_STYLE: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  borderTop: "1px solid #292521",
  paddingTop: "24px",
  fontSize: "22px",
  color: "#e2b86b",
};

/**
 * Generates the shared 1200x630 Open Graph PNG card for the documentation site.
 */
export default async function OpenGraphImage() {
  return new ImageResponse(
    <div style={CONTAINER_STYLE}>
      <div style={HEADER_ROW_STYLE}>
        <DevToolsLogoIcon size={52} />
        <span style={WORDMARK_STYLE}>{SITE_NAME.toLowerCase()}</span>
      </div>
      <div style={BODY_BLOCK_STYLE}>
        <div style={TITLE_STYLE}>
          Local Performance &amp; Web Auditing for Humans and Agents
        </div>
        <div style={DESC_STYLE}>{SITE_DESCRIPTION}</div>
      </div>
      <div style={FOOTER_ROW_STYLE}>
        <span>Lighthouse CLI · Performance Budgets · Agent Mode</span>
        <span>{resolveSiteUrl().replace(/^https?:\/\//, "")}</span>
      </div>
    </div>,
    size,
  );
}
