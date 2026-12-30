import {
  DEVTOOLS_LOGO_CSS_PALETTE,
  DEVTOOLS_LOGO_GLYPH_PATH,
  DEVTOOLS_LOGO_STROKE_WIDTH,
  DEVTOOLS_LOGO_VIEW_BOX,
  getDevToolsLogoRects,
} from "@devtools/core";

const LOGO_RECTS = getDevToolsLogoRects(DEVTOOLS_LOGO_CSS_PALETTE);

/**
 * Square DevTools beveled gold keycap prompt SVG icon shared across the shell header and dashboard hero.
 *
 * @param props - Icon sizing props.
 */
export function DevToolsLogoIcon({ size = 22 }: { readonly size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={DEVTOOLS_LOGO_VIEW_BOX}
      fill="none"
      aria-hidden="true"
    >
      {LOGO_RECTS.map(({ key, ...rectProps }) => (
        <rect key={key} {...rectProps} />
      ))}
      <path
        d={DEVTOOLS_LOGO_GLYPH_PATH}
        stroke={DEVTOOLS_LOGO_CSS_PALETTE.ink}
        strokeWidth={DEVTOOLS_LOGO_STROKE_WIDTH}
        strokeLinecap="square"
      />
    </svg>
  );
}
