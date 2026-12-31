/**
 * Shared geometry and palette constants for the square DevTools keycap prompt SVG icon.
 *
 * Used by both `apps/frontend` (CSS custom properties) and `site` (hex colors for
 * static markup and `next/og` image generation) to avoid duplicating vector geometry.
 */
export const DEVTOOLS_LOGO_VIEW_BOX = "0 0 24 24";

export const DEVTOOLS_LOGO_GLYPH_PATH = "M6 7.5L10.5 10.8L6 14.2M12.5 14.2H18";

export const DEVTOOLS_LOGO_STROKE_WIDTH = "2.2";

export interface DevToolsLogoPalette {
  readonly bevel: string;
  readonly keycap: string;
  readonly ink: string;
}

export const DEVTOOLS_LOGO_HEX_PALETTE: DevToolsLogoPalette = {
  bevel: "#b68a3e",
  keycap: "#e2b86b",
  ink: "#14110b",
};

export const DEVTOOLS_LOGO_CSS_PALETTE: DevToolsLogoPalette = {
  bevel: "var(--brand-keycap-bevel)",
  keycap: "var(--brand-keycap)",
  ink: "var(--brand-keycap-ink)",
};

export interface DevToolsLogoRectSpec {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rx: number;
  readonly fill: string;
}

/**
 * Returns the layered keycap background `<rect>` descriptors for a given palette.
 */
export function getDevToolsLogoRects(
  palette: DevToolsLogoPalette,
): readonly DevToolsLogoRectSpec[] {
  return [
    {
      key: "bevel",
      x: 0,
      y: 0,
      width: 24,
      height: 24,
      rx: 3,
      fill: palette.bevel,
    },
    {
      key: "keycap",
      x: 0,
      y: 0,
      width: 24,
      height: 21,
      rx: 3,
      fill: palette.keycap,
    },
  ];
}
