"use client";

import { useSyncExternalStore } from "react";
import {
  createLocalStorageStore,
  resolveBrowserWindow,
  type LocalStorageEnvironment,
} from "../local-storage/local-storage";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export interface ThemeSnapshot {
  mode: ThemeMode;
  resolved: ResolvedTheme;
}

export interface ThemeEnvironment extends LocalStorageEnvironment {
  document?: Document;
  matchMedia?: (query: string) => MediaQueryList;
}

export const THEME_STORAGE_KEY = "devtools-theme";
const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

/**
 * Synchronous inline boot script injected into `<head>` so static-export pages
 * resolve and apply the `.dark` class and `color-scheme` before first paint.
 */
export const THEME_INIT_SCRIPT =
  '(function(){try{var v=null;try{v=localStorage.getItem("devtools-theme");}catch(e){}var m=v==="light"||v==="dark"||v==="system"?v:"system";var r=m==="system"?(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):m;var d=document.documentElement;d.classList.toggle("dark",r==="dark");d.style.colorScheme=r;}catch(e){}})();';

const SERVER_SNAPSHOT: ThemeSnapshot = {
  mode: "system",
  resolved: "light",
};

let cachedSnapshot: ThemeSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();

function parseThemeMode(raw: string | null): ThemeMode {
  if (raw === "light" || raw === "dark" || raw === "system") {
    return raw;
  }
  return "system";
}

const themeModeStore = createLocalStorageStore<ThemeMode>({
  key: THEME_STORAGE_KEY,
  defaultValue: "system",
  parse: parseThemeMode,
  serialize: (mode) => mode,
});

function resolveDocument(env?: ThemeEnvironment): Document | undefined {
  if (env && "document" in env) {
    return env.document;
  }
  return typeof document !== "undefined" ? document : undefined;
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

function resolveTheme(mode: ThemeMode, env?: ThemeEnvironment): ResolvedTheme {
  return mode === "system"
    ? resolvePrefersDark(env)
      ? "dark"
      : "light"
    : mode;
}

function computeSnapshot(env?: ThemeEnvironment): ThemeSnapshot {
  const win = resolveBrowserWindow(env);
  if (!win) {
    return SERVER_SNAPSHOT;
  }
  const mode = themeModeStore.getSnapshot(env);
  return { mode, resolved: resolveTheme(mode, env) };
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
  themeModeStore.setValue(mode, env);
  const resolved = resolveTheme(mode, env);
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
  const win = resolveBrowserWindow(env);
  listeners.add(listener);
  const removeListener = () => {
    listeners.delete(listener);
  };
  if (!win) {
    return removeListener;
  }

  const syncFromEnvironment = () => {
    const next = computeSnapshot(env);
    applyThemeToDocument(next.resolved, env);
    if (updateCachedSnapshot(next)) {
      notifyListeners();
    }
  };

  const unsubscribeStore = themeModeStore.subscribe(syncFromEnvironment, env);

  const matchMediaFn =
    env && "matchMedia" in env ? env.matchMedia : win.matchMedia?.bind(win);
  const mediaQuery = matchMediaFn ? matchMediaFn(DARK_MEDIA_QUERY) : undefined;

  mediaQuery?.addEventListener("change", syncFromEnvironment);
  syncFromEnvironment();

  return () => {
    removeListener();
    unsubscribeStore();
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
