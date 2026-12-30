import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createLocalStorageStore, useLocalStorage } from "./local-storage";

interface CounterState {
  count: number;
}

function createCounterStore(key = "test-counter") {
  return createLocalStorageStore<CounterState>({
    key,
    defaultValue: { count: 0 },
    parse: (raw) => {
      if (raw === null || raw.length === 0) {
        return { count: 0 };
      }
      try {
        const parsed = JSON.parse(raw) as Partial<CounterState>;
        return typeof parsed.count === "number"
          ? { count: parsed.count }
          : { count: 0 };
      } catch {
        return { count: 0 };
      }
    },
    serialize: (value) => JSON.stringify(value),
    isEqual: (a, b) => a.count === b.count,
  });
}

describe("createLocalStorageStore", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("returns defaultValue for SSR and handles undefined window safely", () => {
    const store = createCounterStore();

    expect(store.getServerSnapshot()).toEqual({ count: 0 });
    expect(store.getSnapshot({ window: undefined })).toEqual({ count: 0 });

    const listener = vi.fn();
    const unsub = store.subscribe(listener, { window: undefined });
    store.setValue({ count: 5 }, { window: undefined });

    expect(listener).not.toHaveBeenCalled();
    expect(store.getSnapshot({ window: undefined })).toEqual({ count: 0 });
    unsub();
  });

  it("reads, writes, caches referentially, and notifies on browser storage changes", () => {
    const store = createCounterStore();

    const first = store.getSnapshot();
    expect(first).toEqual({ count: 0 });
    expect(store.getSnapshot()).toBe(first);

    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    store.setValue({ count: 3 });
    expect(window.localStorage.getItem("test-counter")).toBe('{"count":3}');
    expect(store.getSnapshot()).toEqual({ count: 3 });
    expect(listener).toHaveBeenCalledOnce();

    // Equal value via custom isEqual does not notify or break referential stability
    const stableRef = store.getSnapshot();
    store.setValue({ count: 3 });
    expect(store.getSnapshot()).toBe(stableRef);
    expect(listener).toHaveBeenCalledOnce();

    unsubscribe();
  });

  it("syncs across tabs on matching StorageEvent and ignores unrelated keys", () => {
    const store = createCounterStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    window.localStorage.setItem("test-counter", '{"count":7}');
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "other-key",
        newValue: '{"count":99}',
      }),
    );
    expect(listener).not.toHaveBeenCalled();

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "test-counter",
        newValue: '{"count":7}',
      }),
    );
    expect(listener).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toEqual({ count: 7 });

    window.localStorage.removeItem("test-counter");
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toEqual({ count: 0 });

    unsubscribe();
  });

  it("syncs initial snapshot when storage changed before subscribe", () => {
    const store = createCounterStore();
    expect(store.getSnapshot()).toEqual({ count: 0 });

    window.localStorage.setItem("test-counter", '{"count":4}');
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    expect(listener).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toEqual({ count: 4 });
    unsubscribe();
  });

  it("guards throwing localStorage getter, getItem, and setItem with in-memory fallback", () => {
    const store = createCounterStore();
    const throwingWindow = {
      get localStorage() {
        throw new Error("SecurityError");
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as Window & typeof globalThis;

    expect(store.getSnapshot({ window: throwingWindow })).toEqual({ count: 0 });

    const throwingStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    const throwingEnv = { window, storage: throwingStorage };

    expect(store.getSnapshot(throwingEnv)).toEqual({ count: 0 });

    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener, throwingEnv);

    store.setValue({ count: 11 }, throwingEnv);
    expect(store.getSnapshot(throwingEnv)).toEqual({ count: 11 });
    expect(listener).toHaveBeenCalledOnce();

    // Matching StorageEvent clears in-memory fallback and re-reads storage
    window.dispatchEvent(
      new StorageEvent("storage", { key: "test-counter", newValue: null }),
    );
    expect(store.getSnapshot(throwingEnv)).toEqual({ count: 0 });
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
  });

  it("supports default Object.is equality and useLocalStorage hook", () => {
    const store = createLocalStorageStore<string>({
      key: "test-label",
      defaultValue: "initial",
      parse: (raw) => raw ?? "initial",
      serialize: (value) => value,
    });

    const { result, unmount } = renderHook(() => useLocalStorage(store));
    expect(result.current[0]).toBe("initial");

    act(() => {
      result.current[1]("updated");
    });

    expect(result.current[0]).toBe("updated");
    expect(window.localStorage.getItem("test-label")).toBe("updated");
    unmount();
  });

  it("caches parsed object identity by raw storage string without custom isEqual", () => {
    const parse = vi.fn((raw: string | null) => ({
      count: Number(raw ?? 0),
    }));
    const store = createLocalStorageStore<{ count: number }>({
      key: "test-object-no-isequal",
      defaultValue: { count: 0 },
      parse,
      serialize: (value) => String(value.count),
    });

    const first = store.getSnapshot();
    const second = store.getSnapshot();
    expect(first).toEqual({ count: 0 });
    expect(second).toBe(first);
    expect(parse).toHaveBeenCalledOnce();

    const { result, unmount } = renderHook(() => useLocalStorage(store));
    expect(result.current[0]).toBe(first);

    act(() => {
      result.current[1]({ count: 2 });
    });
    expect(result.current[0]).toEqual({ count: 2 });
    expect(window.localStorage.getItem("test-object-no-isequal")).toBe("2");
    unmount();
  });

  it("notifies subscribers on matching StorageEvent even when getSnapshot already cached the value", () => {
    const store = createCounterStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    window.localStorage.setItem("test-counter", '{"count":12}');
    // Pre-event read caches { count: 12 } before the queued StorageEvent arrives
    expect(store.getSnapshot()).toEqual({ count: 12 });
    expect(listener).not.toHaveBeenCalled();

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "test-counter",
        newValue: '{"count":12}',
      }),
    );
    expect(listener).toHaveBeenCalledOnce();

    unsubscribe();
  });
});
