"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type CopyStatus = "idle" | "copied" | "failed";

export async function defaultWriteClipboard(value: string): Promise<void> {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.clipboard.writeText !== "function"
  ) {
    throw new Error("Clipboard API is unavailable");
  }
  await navigator.clipboard.writeText(value);
}

/**
 * Manages clipboard write execution and timed status reset for copy action buttons.
 */
export function useClipboardCopy(
  writeClipboard: (value: string) => Promise<void> = defaultWriteClipboard,
  resetDelayMs = 1400,
): {
  readonly status: CopyStatus;
  readonly copy: (text: string) => Promise<void>;
} {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const copy = useCallback(
    async (text: string) => {
      let nextStatus: CopyStatus = "copied";
      try {
        await writeClipboard(text);
      } catch {
        nextStatus = "failed";
      }
      setStatus(nextStatus);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setStatus("idle");
        timerRef.current = null;
      }, resetDelayMs);
    },
    [resetDelayMs, writeClipboard],
  );

  return { status, copy } as const;
}
