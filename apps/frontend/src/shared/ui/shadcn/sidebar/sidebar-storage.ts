import { createLocalStorageStore, type LocalStorageStore } from "@/shared/lib";

export const SIDEBAR_STORAGE_KEY = "sidebar_state";

export function parseSidebarOpen(raw: string | null): boolean | null {
  if (raw === null) {
    return null;
  }
  return raw === "true";
}

export function serializeSidebarOpen(value: boolean | null): string {
  return String(Boolean(value));
}

export function createSidebarStorageStore(): LocalStorageStore<boolean | null> {
  return createLocalStorageStore<boolean | null>({
    key: SIDEBAR_STORAGE_KEY,
    defaultValue: null,
    parse: parseSidebarOpen,
    serialize: serializeSidebarOpen,
  });
}

export const sidebarStorageStore = createSidebarStorageStore();
