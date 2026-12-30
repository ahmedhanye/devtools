"use client";

import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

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
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const THEME_SWITCHING_CLASS = "theme-switching";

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
let switchingGeneration = 0;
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

function resolveMatchMedia(
  env?: ThemeEnvironment,
): ((query: string) => MediaQueryList) | undefined {
  if (env && "matchMedia" in env) {
    return env.matchMedia;
  }
  const win = resolveBrowserWindow(env);
  return win && typeof win.matchMedia === "function"
    ? win.matchMedia.bind(win)
    : undefined;
}

function resolvePrefersDark(env?: ThemeEnvironment): boolean {
  const matchMediaFn = resolveMatchMedia(env);
  return matchMediaFn ? matchMediaFn(DARK_MEDIA_QUERY).matches : false;
}

function resolvePrefersReducedMotion(env?: ThemeEnvironment): boolean {
  const matchMediaFn = resolveMatchMedia(env);
  return matchMediaFn ? matchMediaFn(REDUCED_MOTION_QUERY).matches : false;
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
  const root = doc.documentElement;
  const shouldBeDark = resolved === "dark";
  const isCurrentlyDark = root.classList.contains("dark");
  if (isCurrentlyDark === shouldBeDark) {
    root.style.colorScheme = resolved;
    return;
  }

  root.classList.add(THEME_SWITCHING_CLASS);
  root.classList.toggle("dark", shouldBeDark);
  root.style.colorScheme = resolved;

  const win = resolveBrowserWindow(env);
  if (win && typeof win.getComputedStyle === "function") {
    void win.getComputedStyle(root).getPropertyValue("color");
  }

  const generation = ++switchingGeneration;
  const clearSwitching = () => {
    if (switchingGeneration === generation) {
      root.classList.remove(THEME_SWITCHING_CLASS);
    }
  };

  if (win && typeof win.requestAnimationFrame === "function") {
    win.requestAnimationFrame(() => {
      win.requestAnimationFrame(clearSwitching);
    });
  } else {
    clearSwitching();
  }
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

let latestThemeRequestId = 0;

/**
 * Persists the selected theme mode, applies `.dark` and `color-scheme` to
 * `document.documentElement`, and notifies subscribed components.
 *
 * @param mode - Desired appearance mode (`"light"`, `"dark"`, or `"system"`).
 * @param env - Optional browser environment seam for testing.
 */
export function setThemeMode(mode: ThemeMode, env?: ThemeEnvironment): void {
  latestThemeRequestId += 1;
  themeModeStore.setValue(mode, env);
  const resolved = resolveTheme(mode, env);
  applyThemeToDocument(resolved, env);
  if (updateCachedSnapshot({ mode, resolved })) {
    notifyListeners();
  }
}

function isTopLevelWindow(win: Window & typeof globalThis): boolean {
  try {
    return win.self === win.top;
  } catch {
    return false;
  }
}

/**
 * Transitions to the selected theme mode using the browser View Transitions API
 * when supported and reduced motion is not preferred, keeping CSS transitions
 * synchronized across the viewport.
 *
 * @param mode - Desired appearance mode (`"light"`, `"dark"`, or `"system"`).
 * @param env - Optional browser environment seam for testing.
 */
export function transitionThemeMode(
  mode: ThemeMode,
  env?: ThemeEnvironment,
): void {
  const doc = resolveDocument(env);
  const win = resolveBrowserWindow(env);
  const nextResolved = resolveTheme(mode, env);
  const isVisualChange = doc
    ? doc.documentElement.classList.contains("dark") !==
      (nextResolved === "dark")
    : false;

  const requestId = ++latestThemeRequestId;

  if (
    !isVisualChange ||
    !doc ||
    !win ||
    !isTopLevelWindow(win) ||
    typeof doc.startViewTransition !== "function" ||
    resolvePrefersReducedMotion(env)
  ) {
    setThemeMode(mode, env);
    return;
  }

  doc.startViewTransition(() => {
    if (requestId !== latestThemeRequestId) {
      return;
    }
    flushSync(() => {
      setThemeMode(mode, env);
    });
  });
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

  const matchMediaFn = resolveMatchMedia(env);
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
