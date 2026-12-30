import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SHELL_THEME_STORAGE_KEY,
  getShellTheme,
  resolveShellTheme,
  subscribeStoredShellTheme,
  subscribeSystemShellTheme,
  writeStoredShellTheme,
} from "./shell-theme";

type MatchMediaListener = (event: { matches: boolean }) => void;

function stubMatchMedia(initialDark: boolean): {
  emitChange: (dark: boolean) => void;
  getListenerCount: () => number;
} {
  let matches = initialDark;
  const listeners = new Set<MatchMediaListener>();

  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      get matches() {
        return matches;
      },
      media: "(prefers-color-scheme: dark)",
      addEventListener: (_event: string, listener: MatchMediaListener) => {
        listeners.add(listener);
      },
      removeEventListener: (_event: string, listener: MatchMediaListener) => {
        listeners.delete(listener);
      },
    })),
  );

  return {
    emitChange(dark: boolean) {
      matches = dark;
      for (const listener of listeners) {
        listener({ matches: dark });
      }
    },
    getListenerCount() {
      return listeners.size;
    },
  };
}

describe("shell-theme", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("falls back to matchMedia when localStorage has no stored theme", () => {
    stubMatchMedia(true);
    expect(resolveShellTheme()).toBe("dark");

    stubMatchMedia(false);
    expect(resolveShellTheme()).toBe("light");
  });

  it("persists shell theme to localStorage and prefers stored value over matchMedia", () => {
    stubMatchMedia(true);
    writeStoredShellTheme("light");

    expect(window.localStorage.getItem(SHELL_THEME_STORAGE_KEY)).toBe("light");
    expect(resolveShellTheme()).toBe("light");

    stubMatchMedia(false);
    writeStoredShellTheme("dark");

    expect(window.localStorage.getItem(SHELL_THEME_STORAGE_KEY)).toBe("dark");
    expect(resolveShellTheme()).toBe("dark");
  });

  it("ignores invalid stored values and handles localStorage errors gracefully", () => {
    stubMatchMedia(true);
    window.localStorage.setItem(SHELL_THEME_STORAGE_KEY, "sepia");
    expect(resolveShellTheme()).toBe("dark");

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    expect(resolveShellTheme()).toBe("dark");
  });

  it("returns Storybook themes with light/dark base and DevTools UI branding", () => {
    const lightTheme = getShellTheme("light");
    const darkTheme = getShellTheme("dark");

    expect(lightTheme.base).toBe("light");
    expect(lightTheme.brandTitle).toBe("DevTools UI");
    expect(darkTheme.base).toBe("dark");
    expect(darkTheme.brandTitle).toBe("DevTools UI");
  });

  it("subscribes to system color scheme changes only when no stored override exists", () => {
    const media = stubMatchMedia(false);
    const changes: string[] = [];

    const unsubscribe = subscribeSystemShellTheme((mode) => {
      changes.push(mode);
    });

    expect(media.getListenerCount()).toBe(1);

    media.emitChange(true);
    expect(changes).toEqual(["dark"]);

    writeStoredShellTheme("light");
    media.emitChange(false);
    expect(changes).toEqual(["dark"]);

    unsubscribe();
    expect(media.getListenerCount()).toBe(0);
  });

  it("subscribes to cross-tab storage changes for SHELL_THEME_STORAGE_KEY", () => {
    stubMatchMedia(false);
    const changes: string[] = [];
    const unsubscribe = subscribeStoredShellTheme((mode) => {
      changes.push(mode);
    });

    window.dispatchEvent(
      new StorageEvent("storage", { key: "unrelated-key", newValue: "light" }),
    );
    expect(changes).toEqual([]);

    // Resolves current stored theme rather than stale event.newValue.
    writeStoredShellTheme("dark");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: SHELL_THEME_STORAGE_KEY,
        newValue: "light",
      }),
    );

    // Storage-wide clear (key: null) falls back to system preference.
    window.localStorage.clear();
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: null,
        newValue: null,
      }),
    );
    expect(changes).toEqual(["dark", "light"]);

    unsubscribe();
    writeStoredShellTheme("dark");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: SHELL_THEME_STORAGE_KEY,
        newValue: "dark",
      }),
    );
    expect(changes).toEqual(["dark", "light"]);
  });
});
