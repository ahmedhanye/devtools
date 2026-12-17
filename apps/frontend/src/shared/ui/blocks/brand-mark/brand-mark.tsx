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
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="0"
        y="0"
        width="24"
        height="24"
        rx="3"
        fill="var(--brand-keycap-bevel)"
      />
      <rect
        x="0"
        y="0"
        width="24"
        height="21"
        rx="3"
        fill="var(--brand-keycap)"
      />
      <path
        d="M6 7.5L10.5 10.8L6 14.2M12.5 14.2H18"
        stroke="var(--brand-keycap-ink)"
        strokeWidth="2.2"
        strokeLinecap="square"
      />
    </svg>
  );
}
