import { runInNewContext } from "node:vm";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getServerThemeSnapshot,
  getThemeSnapshot,
  setThemeMode,
  subscribeToTheme,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  transitionThemeMode,
  useTheme,
} from "./theme";

function createMockMediaQueryList(initialMatches: boolean) {
  let matches = initialMatches;
  const changeListeners = new Set<() => void>();
  const mql = {
    get matches() {
      return matches;
    },
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addEventListener: (_type: string, cb: () => void) => {
      changeListeners.add(cb);
    },
    removeEventListener: (_type: string, cb: () => void) => {
      changeListeners.delete(cb);
    },
    dispatchEvent: () => true,
    addListener: () => {},
    removeListener: () => {},
  } as unknown as MediaQueryList;

  return {
    mql,
    setMatches(next: boolean) {
      matches = next;
      for (const cb of changeListeners) {
        cb();
      }
    },
  };
}

describe("theme store", () => {
  beforeEach(() => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    document.documentElement.classList.remove("dark", "theme-switching");
    document.documentElement.style.colorScheme = "";
    setThemeMode("system");
  });

  it("defaults to system mode and light resolved theme when storage is empty", () => {
    const { result, unmount } = renderHook(() => useTheme());
    expect(result.current).toEqual({ mode: "system", resolved: "light" });
    expect(getServerThemeSnapshot()).toEqual({
      mode: "system",
      resolved: "light",
    });
    expect(getThemeSnapshot()).toBe(getThemeSnapshot());
    unmount();
  });

  it("persists dark and light modes to localStorage and updates documentElement", () => {
    const { result, unmount } = renderHook(() => useTheme());

    act(() => {
      setThemeMode("dark");
    });

    expect(result.current).toEqual({ mode: "dark", resolved: "dark" });
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");

    // Calling setThemeMode with the same mode does not emit redundant updates
    const listener = vi.fn();
    const unsub = subscribeToTheme(listener);
    setThemeMode("dark");
    expect(listener).not.toHaveBeenCalled();
    unsub();

    act(() => {
      setThemeMode("light");
    });

    expect(result.current).toEqual({ mode: "light", resolved: "light" });
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");

    unmount();
  });

  it("falls back to system when stored value is invalid", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "midnight");
    const { result, unmount } = renderHook(() => useTheme());
    expect(result.current).toEqual({ mode: "system", resolved: "light" });
    unmount();
  });

  it("syncs across tabs on storage events and ignores unrelated keys", () => {
    const { result, unmount } = renderHook(() => useTheme());

    act(() => {
      window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "unrelated-key",
          newValue: "foo",
        }),
      );
    });
    expect(result.current).toEqual({ mode: "system", resolved: "light" });

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: THEME_STORAGE_KEY,
          newValue: "dark",
        }),
      );
    });
    expect(result.current).toEqual({ mode: "dark", resolved: "dark" });
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    act(() => {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    expect(result.current).toEqual({ mode: "system", resolved: "light" });
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    unmount();
  });

  it("updates resolved theme live on prefers-color-scheme changes in system mode", () => {
    const media = createMockMediaQueryList(false);
    const listener = vi.fn();
    const unsubscribe = subscribeToTheme(listener, {
      window,
      document,
      storage: window.localStorage,
      matchMedia: () => media.mql,
    });

    media.setMatches(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(
      getThemeSnapshot({
        window,
        document,
        storage: window.localStorage,
        matchMedia: () => media.mql,
      }),
    ).toEqual({ mode: "system", resolved: "dark" });
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    // Explicit dark mode notifies once for mode change, then ignores OS light switch
    setThemeMode("dark", {
      window,
      document,
      storage: window.localStorage,
      matchMedia: () => media.mql,
    });
    media.setMatches(false);
    expect(listener).toHaveBeenCalledTimes(2);

    setThemeMode("system", {
      window,
      document,
      storage: window.localStorage,
      matchMedia: () => media.mql,
    });
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    unsubscribe();
  });

  it("handles SSR, missing matchMedia, and throwing storage gracefully", () => {
    expect(getThemeSnapshot({ window: undefined })).toEqual({
      mode: "system",
      resolved: "light",
    });

    const ssrListener = vi.fn();
    const unsubSsr = subscribeToTheme(ssrListener, { window: undefined });
    setThemeMode("dark", { window: undefined, document: undefined });
    unsubSsr();

    const throwingStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const throwingWindow = {
      get localStorage() {
        throw new Error("SecurityError");
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as Window & typeof globalThis;

    expect(
      getThemeSnapshot({
        window: throwingWindow,
        matchMedia: undefined,
      }),
    ).toEqual({ mode: "system", resolved: "light" });

    expect(
      getThemeSnapshot({
        window,
        storage: throwingStorage,
        matchMedia: undefined,
      }),
    ).toEqual({ mode: "system", resolved: "light" });

    const media = createMockMediaQueryList(true);
    const throwingEnv = {
      window,
      document,
      storage: throwingStorage,
      matchMedia: () => media.mql,
    };
    const unsubThrowing = subscribeToTheme(() => {}, throwingEnv);

    setThemeMode("dark", throwingEnv);
    expect(getThemeSnapshot(throwingEnv)).toEqual({
      mode: "dark",
      resolved: "dark",
    });

    // OS preference changes do not override an in-memory explicit dark selection
    media.setMatches(false);
    expect(getThemeSnapshot(throwingEnv)).toEqual({
      mode: "dark",
      resolved: "dark",
    });

    // Switching back to system in memory follows OS preference
    media.setMatches(true);
    setThemeMode("system", throwingEnv);
    expect(getThemeSnapshot(throwingEnv)).toEqual({
      mode: "system",
      resolved: "dark",
    });
    unsubThrowing();

    const unsubNoMatchMedia = subscribeToTheme(() => {}, {
      window: throwingWindow,
      matchMedia: undefined,
    });
    unsubNoMatchMedia();
  });

  it("synchronizes documentElement on subscribe when storage changed before hydration", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "light";

    const unsubscribe = subscribeToTheme(() => {});
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    unsubscribe();
  });

  it("executes THEME_INIT_SCRIPT synchronously against documentElement", () => {
    expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_INIT_SCRIPT).toContain("(prefers-color-scheme: dark)");

    const originalMatchMedia = window.matchMedia;
    const media = createMockMediaQueryList(true);
    window.matchMedia = () => media.mql;

    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, "system");
      runInNewContext(THEME_INIT_SCRIPT, {
        localStorage: window.localStorage,
        window,
        document,
      });
      expect(document.documentElement.classList.contains("dark")).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe("dark");

      window.localStorage.setItem(THEME_STORAGE_KEY, "light");
      runInNewContext(THEME_INIT_SCRIPT, {
        localStorage: window.localStorage,
        window,
        document,
      });
      expect(document.documentElement.classList.contains("dark")).toBe(false);
      expect(document.documentElement.style.colorScheme).toBe("light");

      // Falls back to OS dark mode when localStorage.getItem throws
      runInNewContext(THEME_INIT_SCRIPT, {
        localStorage: {
          getItem: () => {
            throw new Error("SecurityError");
          },
        },
        window,
        document,
      });
      expect(document.documentElement.classList.contains("dark")).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe("dark");
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("suppresses CSS transitions during visual theme changes and clears after double-rAF", () => {
    const rafQueue: FrameRequestCallback[] = [];
    const getComputedStyleSpy = vi.fn(
      () =>
        ({
          getPropertyValue: () => "rgb(0, 0, 0)",
        }) as unknown as CSSStyleDeclaration,
    );
    const customWin = {
      localStorage: window.localStorage,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
      getComputedStyle: getComputedStyleSpy,
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
    } as unknown as Window & typeof globalThis;

    const env = { window: customWin, document };

    // No visual change (already light) does not add theme-switching
    setThemeMode("light", env);
    expect(document.documentElement.classList.contains("theme-switching")).toBe(
      false,
    );
    expect(getComputedStyleSpy).not.toHaveBeenCalled();

    // Switching light -> dark adds theme-switching and flushes style
    setThemeMode("dark", env);
    expect(document.documentElement.classList.contains("theme-switching")).toBe(
      true,
    );
    expect(getComputedStyleSpy).toHaveBeenCalledWith(document.documentElement);
    expect(rafQueue).toHaveLength(1);

    // First rAF schedules second rAF; class remains
    rafQueue.shift()!(0);
    expect(document.documentElement.classList.contains("theme-switching")).toBe(
      true,
    );
    expect(rafQueue).toHaveLength(1);

    // Second rAF removes theme-switching
    rafQueue.shift()!(0);
    expect(document.documentElement.classList.contains("theme-switching")).toBe(
      false,
    );

    // Rapid consecutive switches: stale double-rAF does not clear early
    setThemeMode("light", env);
    expect(document.documentElement.classList.contains("theme-switching")).toBe(
      true,
    );
    // Advance first switch's first rAF so its second rAF is queued
    rafQueue.shift()!(0);
    // Trigger a second visual switch before the first finishes
    setThemeMode("dark", env);
    expect(document.documentElement.classList.contains("theme-switching")).toBe(
      true,
    );
    // Run the stale second rAF from the first switch
    rafQueue.shift()!(0);
    expect(document.documentElement.classList.contains("theme-switching")).toBe(
      true,
    );
    // Complete the latest switch's double rAF
    rafQueue.shift()!(0);
    rafQueue.shift()!(0);
    expect(document.documentElement.classList.contains("theme-switching")).toBe(
      false,
    );
  });

  it("clears theme-switching immediately when requestAnimationFrame or getComputedStyle is unavailable", () => {
    const customWin = {
      localStorage: window.localStorage,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
    } as unknown as Window & typeof globalThis;

    setThemeMode("dark", { window: customWin, document });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("theme-switching")).toBe(
      false,
    );
  });

  it("transitions theme mode via startViewTransition when supported and motion is allowed", () => {
    const { result, unmount } = renderHook(() => useTheme());
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return {} as ViewTransition;
    });
    const fakeDoc = {
      documentElement: document.documentElement,
      startViewTransition,
    } as unknown as Document;

    const matchMedia = vi.fn((query: string) => ({
      matches: false,
      media: query,
    })) as unknown as (query: string) => MediaQueryList;

    act(() => {
      transitionThemeMode("dark", {
        window,
        document: fakeDoc,
        storage: window.localStorage,
        matchMedia,
      });
    });

    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ mode: "dark", resolved: "dark" });
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    // No-op visual change (dark -> dark) skips startViewTransition
    act(() => {
      transitionThemeMode("dark", {
        window,
        document: fakeDoc,
        storage: window.localStorage,
        matchMedia,
      });
    });
    expect(startViewTransition).toHaveBeenCalledTimes(1);

    // Reduced motion skips startViewTransition
    const reducedMotionMatchMedia = vi.fn((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
    })) as unknown as (query: string) => MediaQueryList;

    act(() => {
      transitionThemeMode("light", {
        window,
        document: fakeDoc,
        storage: window.localStorage,
        matchMedia: reducedMotionMatchMedia,
      });
    });
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ mode: "light", resolved: "light" });

    // Missing startViewTransition falls back to direct setThemeMode
    const docWithoutVt = {
      documentElement: document.documentElement,
    } as unknown as Document;

    act(() => {
      transitionThemeMode("dark", {
        window,
        document: docWithoutVt,
        storage: window.localStorage,
        matchMedia,
      });
    });
    expect(result.current).toEqual({ mode: "dark", resolved: "dark" });

    // Missing document / SSR seam is handled gracefully
    act(() => {
      transitionThemeMode("light", {
        window: undefined,
        document: undefined,
      });
    });

    // Embedded iframe (self !== top) skips startViewTransition
    const iframeWin = {
      self: {},
      top: {},
      localStorage: window.localStorage,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
    } as unknown as Window & typeof globalThis;

    act(() => {
      transitionThemeMode("light", {
        window: iframeWin,
        document: fakeDoc,
        storage: window.localStorage,
        matchMedia,
      });
    });
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ mode: "light", resolved: "light" });

    // Cross-origin iframe (accessing top throws) skips startViewTransition
    const crossOriginWin = {
      self: {},
      get top() {
        throw new Error("SecurityError");
      },
      localStorage: window.localStorage,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
    } as unknown as Window & typeof globalThis;

    act(() => {
      transitionThemeMode("dark", {
        window: crossOriginWin,
        document: fakeDoc,
        storage: window.localStorage,
        matchMedia,
      });
    });
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ mode: "dark", resolved: "dark" });

    // Missing window with defined document skips startViewTransition
    act(() => {
      transitionThemeMode("light", {
        window: undefined,
        document: fakeDoc,
        storage: window.localStorage,
        matchMedia,
      });
    });
    expect(startViewTransition).toHaveBeenCalledTimes(1);

    unmount();
  });

  it("discards stale deferred startViewTransition callbacks when superseded by newer theme changes", () => {
    const { result, unmount } = renderHook(() => useTheme());
    const queuedCallbacks: Array<() => void> = [];
    const deferredDoc = {
      documentElement: document.documentElement,
      startViewTransition: vi.fn((cb: () => void) => {
        queuedCallbacks.push(cb);
      }),
    } as unknown as Document;
    const matchMedia = () => createMockMediaQueryList(false).mql;
    const env = {
      window,
      document: deferredDoc,
      storage: window.localStorage,
      matchMedia,
    };

    // Rapid toggle: light -> dark (queued) -> light (synchronous fast path)
    act(() => {
      transitionThemeMode("dark", env);
      transitionThemeMode("light", env);
    });

    expect(queuedCallbacks).toHaveLength(1);
    expect(result.current).toEqual({ mode: "light", resolved: "light" });

    // Firing the stale deferred callback must not revert to dark
    act(() => {
      queuedCallbacks[0]?.();
    });

    expect(result.current).toEqual({ mode: "light", resolved: "light" });
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    // Direct setThemeMode between scheduling and execution also invalidates stale callback
    act(() => {
      transitionThemeMode("dark", env);
      setThemeMode("light", env);
    });

    expect(queuedCallbacks).toHaveLength(2);
    act(() => {
      queuedCallbacks[1]?.();
    });

    expect(result.current).toEqual({ mode: "light", resolved: "light" });
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    unmount();
  });
});
