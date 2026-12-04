"use client";

import { type RefObject, useEffect } from "react";

export interface UseIntersectionOnceOptions {
  readonly enabled: boolean;
  readonly rootMargin: string;
  readonly onIntersect: () => void;
  readonly onUnsupported?: () => void;
}

/**
 * Observes a target element until it intersects once, or runs `onUnsupported` when `IntersectionObserver` is absent.
 */
export function useIntersectionOnce(
  targetRef: RefObject<Element | null>,
  {
    enabled,
    rootMargin,
    onIntersect,
    onUnsupported,
  }: UseIntersectionOnceOptions,
): void {
  useEffect(() => {
    if (!enabled) return undefined;
    const target = targetRef.current;
    if (!target) return undefined;

    if (typeof IntersectionObserver === "undefined") {
      (onUnsupported ?? onIntersect)();
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onIntersect();
          observer.disconnect();
        }
      },
      { rootMargin },
    );

    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [enabled, onIntersect, onUnsupported, rootMargin, targetRef]);
}
