"use client";

import { useSyncExternalStore } from "react";

export interface LocalStorageEnvironment {
  window?: Window & typeof globalThis;
  storage?: Pick<Storage, "getItem" | "setItem">;
}

export interface LocalStorageStoreOptions<T> {
  key: string;
  defaultValue: T;
  parse: (raw: string | null) => T;
  serialize: (value: T) => string;
  isEqual?: (a: T, b: T) => boolean;
}

export interface LocalStorageStore<T> {
  getServerSnapshot: () => T;
  getSnapshot: (env?: LocalStorageEnvironment) => T;
  setValue: (value: T, env?: LocalStorageEnvironment) => void;
  subscribe: (
    listener: () => void,
    env?: LocalStorageEnvironment,
  ) => () => void;
}

export function resolveBrowserWindow(
  env?: LocalStorageEnvironment,
): (Window & typeof globalThis) | undefined {
  if (env && "window" in env) {
    return env.window;
  }
  return typeof window !== "undefined" ? window : undefined;
}

function resolveStorage(
  win: Window & typeof globalThis,
  env?: LocalStorageEnvironment,
): Pick<Storage, "getItem" | "setItem"> | undefined {
  if (env && "storage" in env) {
    return env.storage;
  }
  try {
    return win.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Creates a hydration-safe external `localStorage` store with cross-tab sync,
 * referential snapshot caching, and an in-memory fallback when writes fail.
 *
 * @param options - Storage key, serialization helpers, and equality comparator.
 * @returns External store compatible with `useSyncExternalStore` and imperative callers.
 */
export function createLocalStorageStore<T>(
  options: LocalStorageStoreOptions<T>,
): LocalStorageStore<T> {
  const { key, defaultValue, parse, serialize, isEqual = Object.is } = options;

  let cachedSnapshot: T = defaultValue;
  let hasCachedRaw = false;
  let cachedRaw: string | null = null;
  let hasMemoryValue = false;
  let memoryValue: T = defaultValue;
  const listeners = new Set<() => void>();

  const readValue = (env?: LocalStorageEnvironment): T => {
    const win = resolveBrowserWindow(env);
    if (!win) {
      return defaultValue;
    }
    if (hasMemoryValue) {
      return memoryValue;
    }
    const storage = resolveStorage(win, env);
    let raw: string | null = null;
    if (storage) {
      try {
        raw = storage.getItem(key);
      } catch {
        raw = null;
      }
    }
    if (hasCachedRaw && raw === cachedRaw) {
      return cachedSnapshot;
    }
    const parsed = parse(raw);
    hasCachedRaw = true;
    cachedRaw = raw;
    return parsed;
  };

  const updateCachedSnapshot = (next: T): boolean => {
    if (isEqual(cachedSnapshot, next)) {
      return false;
    }
    cachedSnapshot = next;
    return true;
  };

  const notifyListeners = (): void => {
    for (const listener of listeners) {
      listener();
    }
  };

  const getServerSnapshot = (): T => defaultValue;

  const getSnapshot = (env?: LocalStorageEnvironment): T => {
    const next = readValue(env);
    updateCachedSnapshot(next);
    return cachedSnapshot;
  };

  const setValue = (value: T, env?: LocalStorageEnvironment): void => {
    const win = resolveBrowserWindow(env);
    if (!win) {
      return;
    }
    const storage = resolveStorage(win, env);
    const serialized = serialize(value);
    let persisted = false;
    if (storage) {
      try {
        storage.setItem(key, serialized);
        persisted = true;
      } catch {
        // Ignore storage write failures in private browsing or restricted contexts.
      }
    }
    if (persisted) {
      hasMemoryValue = false;
      hasCachedRaw = true;
      cachedRaw = serialized;
    } else {
      hasMemoryValue = true;
      memoryValue = value;
      hasCachedRaw = false;
    }
    if (updateCachedSnapshot(value)) {
      notifyListeners();
    }
  };

  const subscribe = (
    listener: () => void,
    env?: LocalStorageEnvironment,
  ): (() => void) => {
    listeners.add(listener);
    const win = resolveBrowserWindow(env);
    if (!win) {
      return () => {
        listeners.delete(listener);
      };
    }

    const syncFromStorage = () => {
      const next = readValue(env);
      if (updateCachedSnapshot(next)) {
        notifyListeners();
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== key) {
        return;
      }
      hasMemoryValue = false;
      hasCachedRaw = false;
      updateCachedSnapshot(readValue(env));
      notifyListeners();
    };

    win.addEventListener("storage", handleStorage);
    syncFromStorage();

    return () => {
      listeners.delete(listener);
      win.removeEventListener("storage", handleStorage);
    };
  };

  return {
    getServerSnapshot,
    getSnapshot,
    setValue,
    subscribe,
  };
}

/**
 * Subscribes a React component to a {@link LocalStorageStore} via `useSyncExternalStore`.
 *
 * @param store - External `localStorage` store created by {@link createLocalStorageStore}.
 * @returns Tuple of the current value and setter function.
 */
export function useLocalStorage<T>(
  store: LocalStorageStore<T>,
): [T, (value: T) => void] {
  const value = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );
  return [value, store.setValue];
}
