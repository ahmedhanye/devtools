"use client";

import type { ReactNode } from "react";

import {
  type CopyStatus,
  defaultWriteClipboard,
  useClipboardCopy,
} from "../../lib/use-clipboard-copy";

export interface CopyButtonProps {
  readonly text: string;
  readonly className?: string;
  readonly iconOnly?: boolean;
  readonly ariaLabel?: string;
  readonly title?: string;
  readonly writeClipboard?: (value: string) => Promise<void>;
  readonly resetDelayMs?: number;
}

function renderCopyLabel(status: CopyStatus, iconOnly: boolean): ReactNode {
  if (status === "copied") return iconOnly ? "✓" : "Copied";
  if (status === "failed") return iconOnly ? "!" : "Failed";
  if (!iconOnly) return "Copy";
  return (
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
  );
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
  const { status, copy } = useClipboardCopy(writeClipboard, resetDelayMs);
  const copied = status === "copied";

  return (
    <button
      type="button"
      className={`${className}${copied ? " copied" : ""}`}
      data-copied={copied ? "true" : "false"}
      data-copy-status={status}
      aria-label={ariaLabel}
      title={title}
      onClick={() => {
        void copy(text);
      }}
    >
      {renderCopyLabel(status, iconOnly)}
    </button>
  );
}
