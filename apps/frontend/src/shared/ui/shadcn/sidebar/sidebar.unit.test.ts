import { describe, expect, it } from "vitest";

import {
  SIDEBAR_STORAGE_KEY,
  createSidebarStorageStore,
  parseSidebarOpen,
  serializeSidebarOpen,
} from "./sidebar-storage";

function createMemoryStorage(initial?: Record<string, string>) {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    dump: () => Object.fromEntries(map),
  };
}

describe("sidebar-storage", () => {
  it("parses and serializes persisted sidebar open state", () => {
    expect(parseSidebarOpen(null)).toBeNull();
    expect(parseSidebarOpen("true")).toBe(true);
    expect(parseSidebarOpen("false")).toBe(false);
    expect(serializeSidebarOpen(true)).toBe("true");
    expect(serializeSidebarOpen(false)).toBe("false");
    expect(serializeSidebarOpen(null)).toBe("false");
  });

  it("reads and writes through injected storage seam and supports default fallback", () => {
    const storage = createMemoryStorage({ [SIDEBAR_STORAGE_KEY]: "false" });
    const store = createSidebarStorageStore();

    expect(store.getServerSnapshot()).toBeNull();
    expect(store.getSnapshot({ window, storage })).toBe(false);

    store.setValue(true, { window, storage });
    expect(storage.dump()[SIDEBAR_STORAGE_KEY]).toBe("true");
    expect(store.getSnapshot({ window, storage })).toBe(true);

    // Omitted-argument default path (uses ambient window.localStorage)
    const defaultStore = createSidebarStorageStore();
    expect(defaultStore.getSnapshot()).toBeNull();
  });
});
