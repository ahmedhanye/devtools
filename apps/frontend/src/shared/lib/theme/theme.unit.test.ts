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
    document.documentElement.classList.remove("dark");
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
});
