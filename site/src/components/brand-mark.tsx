export interface DevToolsBrandMarkProps {
  readonly size?: number;
}

/**
 * Shared DevTools terminal prompt SVG mark and wordmark used across `/` and `/docs`.
 */
export function DevToolsBrandMark({ size = 22 }: DevToolsBrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2 font-semibold tracking-tight">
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
      <span>devtools</span>
    </span>
  );
}
