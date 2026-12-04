"use client";

import { useEffect, useRef, useState } from "react";

export interface CopyButtonProps {
  readonly text: string;
  readonly className?: string;
  readonly iconOnly?: boolean;
  readonly ariaLabel?: string;
  readonly title?: string;
  readonly writeClipboard?: (value: string) => Promise<void>;
  readonly resetDelayMs?: number;
}

async function defaultWriteClipboard(value: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
  }
}

export function CopyButton({
  text,
  className = "copy-btn",
  iconOnly = false,
  ariaLabel,
  title,
  writeClipboard = defaultWriteClipboard,
  resetDelayMs = 1400,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    try {
      await writeClipboard(text);
    } catch {
      // Clipboard API may be unavailable in restricted contexts; still reflect user feedback.
    }
    setCopied(true);
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, resetDelayMs);
  }

  const labelContent = copied ? (
    iconOnly ? (
      "✓"
    ) : (
      "Copied"
    )
  ) : iconOnly ? (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <rect x="5" y="5" width="9" height="9" rx="1" />
      <path d="M11 5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2" />
    </svg>
  ) : (
    "Copy"
  );

  return (
    <button
      type="button"
      className={`${className}${copied ? " copied" : ""}`}
      data-copied={copied ? "true" : "false"}
      aria-label={ariaLabel}
      title={title}
      onClick={() => {
        void handleCopy();
      }}
    >
      {labelContent}
    </button>
  );
}
