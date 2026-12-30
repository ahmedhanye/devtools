import {
  DEVTOOLS_LOGO_GLYPH_PATH,
  DEVTOOLS_LOGO_HEX_PALETTE,
  DEVTOOLS_LOGO_STROKE_WIDTH,
  DEVTOOLS_LOGO_VIEW_BOX,
  getDevToolsLogoRects,
} from "@devtools/core";

const HEX_RECTS = getDevToolsLogoRects(DEVTOOLS_LOGO_HEX_PALETTE);

export interface DevToolsBrandMarkProps {
  readonly size?: number;
}

/**
 * Square DevTools keycap prompt SVG icon shared by the header brand mark and Open Graph card.
 *
 * @param props - Icon sizing props.
 */
export function DevToolsLogoIcon({ size = 22 }: DevToolsBrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={DEVTOOLS_LOGO_VIEW_BOX}
      fill="none"
      aria-hidden="true"
    >
      {HEX_RECTS.map(({ key, ...rectProps }) => (
        <rect key={key} {...rectProps} />
      ))}
      <path
        d={DEVTOOLS_LOGO_GLYPH_PATH}
        stroke={DEVTOOLS_LOGO_HEX_PALETTE.ink}
        strokeWidth={DEVTOOLS_LOGO_STROKE_WIDTH}
        strokeLinecap="square"
      />
    </svg>
  );
}

/**
 * Shared DevTools terminal prompt SVG mark and wordmark used across `/` and `/docs`.
 *
 * @param props - Brand mark sizing props.
 */
export function DevToolsBrandMark({ size = 22 }: DevToolsBrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2 text-[0.9375rem] leading-none font-semibold tracking-tight">
      <DevToolsLogoIcon size={size} />
      <span>devtools</span>
    </span>
  );
}
