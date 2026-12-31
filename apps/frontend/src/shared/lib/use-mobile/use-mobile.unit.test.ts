import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  getMobileSnapshot,
  getServerMobileSnapshot,
  subscribeMobileMedia,
  useIsMobile,
} from "./use-mobile";

describe("useIsMobile", () => {
  it("returns true when viewport width is below mobile breakpoint", () => {
    const addEventListener =
      vi.fn<(type: string, listener: EventListener) => void>();
    const removeEventListener =
      vi.fn<(type: string, listener: EventListener) => void>();
    window.matchMedia = vi
      .fn<(query: string) => MediaQueryList>()
      .mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        // oxlint-disable-next-line typescript/no-deprecated -- MediaQueryList mock implements deprecated DOM members for type completeness
        addListener: vi.fn<() => void>(),
        // oxlint-disable-next-line typescript/no-deprecated -- MediaQueryList mock implements deprecated DOM members for type completeness
        removeListener: vi.fn<() => void>(),
        addEventListener,
        removeEventListener,
        dispatchEvent: vi.fn<() => boolean>(),
      }));
    window.innerWidth = 500;

    const { result, unmount } = renderHook(() => useIsMobile());
    expect(result.current).toBe(true);
    expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 767px)");
    expect(addEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    unmount();
    expect(removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
  });

  it("returns false when viewport width is at or above mobile breakpoint", () => {
    window.matchMedia = vi
      .fn<(query: string) => MediaQueryList>()
      .mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        // oxlint-disable-next-line typescript/no-deprecated -- MediaQueryList mock implements deprecated DOM members for type completeness
        addListener: vi.fn<() => void>(),
        // oxlint-disable-next-line typescript/no-deprecated -- MediaQueryList mock implements deprecated DOM members for type completeness
        removeListener: vi.fn<() => void>(),
        addEventListener: vi.fn<() => void>(),
        removeEventListener: vi.fn<() => void>(),
        dispatchEvent: vi.fn<() => boolean>(),
      }));
    window.innerWidth = 1024;

    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(false);
    expect(getMobileSnapshot()).toBe(false);
    expect(getServerMobileSnapshot()).toBe(false);
  });

  it("safely falls back during SSR or when window.matchMedia is unavailable", () => {
    const originalMatchMedia = window.matchMedia;
    try {
      // @ts-expect-error simulating SSR
      delete window.matchMedia;
      expect(getMobileSnapshot()).toBe(false);
      const unsubscribe = subscribeMobileMedia(() => {});
      expect(typeof unsubscribe).toBe("function");
      unsubscribe();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("subscribes and unsubscribes via subscribeMobileMedia", () => {
    const addEventListener = vi.fn<() => void>();
    const removeEventListener = vi.fn<() => void>();
    window.matchMedia = vi
      .fn<(query: string) => Partial<MediaQueryList>>()
      .mockReturnValue({
        matches: false,
        addEventListener,
        removeEventListener,
      }) as unknown as typeof window.matchMedia;
    const cb = vi.fn<() => void>();
    const unsubscribe = subscribeMobileMedia(cb);
    expect(addEventListener).toHaveBeenCalledWith("change", cb);
    unsubscribe();
    expect(removeEventListener).toHaveBeenCalledWith("change", cb);
  });
});
