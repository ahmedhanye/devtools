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
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect x="0" y="0" width="24" height="24" rx="3" fill="#b68a3e" />
      <rect x="0" y="0" width="24" height="21" rx="3" fill="#e2b86b" />
      <path
        d="M6 7.5L10.5 10.8L6 14.2M12.5 14.2H18"
        stroke="#14110b"
        strokeWidth="2.2"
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
