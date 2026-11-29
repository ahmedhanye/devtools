"use client";

import { useSyncExternalStore } from "react";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export interface ThemeSnapshot {
  mode: ThemeMode;
  resolved: ResolvedTheme;
}

export interface ThemeEnvironment {
  window?: Window & typeof globalThis;
  document?: Document;
  storage?: Pick<Storage, "getItem" | "setItem">;
  matchMedia?: (query: string) => MediaQueryList;
}

export const THEME_STORAGE_KEY = "devtools-theme";
const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

/**
 * Synchronous inline boot script injected into `<head>` so static-export pages
 * resolve and apply the `.dark` class and `color-scheme` before first paint.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(THEME_STORAGE_KEY)};var v=localStorage.getItem(k);var m=v==="light"||v==="dark"||v==="system"?v:"system";var r=m==="system"?(window.matchMedia(${JSON.stringify(DARK_MEDIA_QUERY)}).matches?"dark":"light"):m;var d=document.documentElement;d.classList.toggle("dark",r==="dark");d.style.colorScheme=r;}catch(e){}})();`;

const SERVER_SNAPSHOT: ThemeSnapshot = {
  mode: "system",
  resolved: "light",
};

let cachedSnapshot: ThemeSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();

function resolveBrowserWindow(
  env?: ThemeEnvironment,
): (Window & typeof globalThis) | undefined {
  if (env && "window" in env) {
    return env.window;
  }
  return typeof window !== "undefined" ? window : undefined;
}

function resolveDocument(env?: ThemeEnvironment): Document | undefined {
  if (env && "document" in env) {
    return env.document;
  }
  return typeof document !== "undefined" ? document : undefined;
}

function resolveStorage(
  env?: ThemeEnvironment,
): Pick<Storage, "getItem" | "setItem"> | undefined {
  if (env && "storage" in env) {
    return env.storage;
  }
  const win = resolveBrowserWindow(env);
  if (!win) {
    return undefined;
  }
  try {
    return win.localStorage;
  } catch {
    return undefined;
  }
}

function parseThemeMode(raw: string | null): ThemeMode {
  if (raw === "light" || raw === "dark" || raw === "system") {
    return raw;
  }
  return "system";
}

function resolvePrefersDark(env?: ThemeEnvironment): boolean {
  const matchMediaFn =
    env && "matchMedia" in env
      ? env.matchMedia
      : resolveBrowserWindow(env)?.matchMedia?.bind(resolveBrowserWindow(env));
  if (!matchMediaFn) {
    return false;
  }
  return matchMediaFn(DARK_MEDIA_QUERY).matches;
}

function computeSnapshot(env?: ThemeEnvironment): ThemeSnapshot {
  const win = resolveBrowserWindow(env);
  if (!win) {
    return SERVER_SNAPSHOT;
  }
  const storage = resolveStorage(env);
  let stored: string | null = null;
  if (storage) {
    try {
      stored = storage.getItem(THEME_STORAGE_KEY);
    } catch {
      stored = null;
    }
  }
  const mode = parseThemeMode(stored);
  const resolved: ResolvedTheme =
    mode === "system" ? (resolvePrefersDark(env) ? "dark" : "light") : mode;
  return { mode, resolved };
}

function updateCachedSnapshot(next: ThemeSnapshot): boolean {
  if (
    cachedSnapshot.mode === next.mode &&
    cachedSnapshot.resolved === next.resolved
  ) {
    return false;
  }
  cachedSnapshot = next;
  return true;
}

function applyThemeToDocument(
  resolved: ResolvedTheme,
  env?: ThemeEnvironment,
): void {
  const doc = resolveDocument(env);
  if (!doc) {
    return;
  }
  doc.documentElement.classList.toggle("dark", resolved === "dark");
  doc.documentElement.style.colorScheme = resolved;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Returns the deterministic server-side theme snapshot used during static prerendering.
 */
export function getServerThemeSnapshot(): ThemeSnapshot {
  return SERVER_SNAPSHOT;
}

/**
 * Reads the current theme snapshot, returning a referentially stable object
 * when `mode` and `resolved` have not changed.
 *
 * @param env - Optional browser environment seam for testing.
 */
export function getThemeSnapshot(env?: ThemeEnvironment): ThemeSnapshot {
  const next = computeSnapshot(env);
  updateCachedSnapshot(next);
  return cachedSnapshot;
}

/**
 * Persists the selected theme mode, applies `.dark` and `color-scheme` to
 * `document.documentElement`, and notifies subscribed components.
 *
 * @param mode - Desired appearance mode (`"light"`, `"dark"`, or `"system"`).
 * @param env - Optional browser environment seam for testing.
 */
export function setThemeMode(mode: ThemeMode, env?: ThemeEnvironment): void {
  const storage = resolveStorage(env);
  if (storage) {
    try {
      storage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage write failures in private browsing or restricted contexts.
    }
  }
  const resolved: ResolvedTheme =
    mode === "system" ? (resolvePrefersDark(env) ? "dark" : "light") : mode;
  applyThemeToDocument(resolved, env);
  if (updateCachedSnapshot({ mode, resolved })) {
    notifyListeners();
  }
}

/**
 * Subscribes to theme changes from `setThemeMode`, cross-tab `storage` events,
 * and live `prefers-color-scheme` media query updates.
 *
 * @param listener - Callback invoked when the active theme snapshot changes.
 * @param env - Optional browser environment seam for testing.
 * @returns Cleanup function removing all registered listeners.
 */
export function subscribeToTheme(
  listener: () => void,
  env?: ThemeEnvironment,
): () => void {
  listeners.add(listener);
  const win = resolveBrowserWindow(env);
  if (!win) {
    return () => {
      listeners.delete(listener);
    };
  }

  const syncFromEnvironment = () => {
    const next = computeSnapshot(env);
    applyThemeToDocument(next.resolved, env);
    if (updateCachedSnapshot(next)) {
      notifyListeners();
    }
  };

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) {
      return;
    }
    syncFromEnvironment();
  };

  const matchMediaFn =
    env && "matchMedia" in env ? env.matchMedia : win.matchMedia?.bind(win);
  const mediaQuery = matchMediaFn ? matchMediaFn(DARK_MEDIA_QUERY) : undefined;

  win.addEventListener("storage", handleStorage);
  mediaQuery?.addEventListener("change", syncFromEnvironment);

  return () => {
    listeners.delete(listener);
    win.removeEventListener("storage", handleStorage);
    mediaQuery?.removeEventListener("change", syncFromEnvironment);
  };
}

/**
 * Subscribes to the active theme mode and resolved appearance using `useSyncExternalStore`.
 */
export function useTheme(): ThemeSnapshot {
  return useSyncExternalStore(
    subscribeToTheme,
    getThemeSnapshot,
    getServerThemeSnapshot,
  );
}
