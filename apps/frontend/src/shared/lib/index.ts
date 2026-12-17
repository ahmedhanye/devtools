/**
 * Shared frontend utilities and hydration-safe React hooks.
 *
 * @packageDocumentation
 */
export { cn } from "./cn/cn";
export {
  // fallow-ignore-next-line unused-export -- generic localStorage store exported for upcoming consumers
  createLocalStorageStore,
  // fallow-ignore-next-line unused-export -- generic localStorage hook exported for upcoming consumers
  useLocalStorage,
  // fallow-ignore-next-line unused-type -- generic localStorage store types exported for upcoming consumers
  type LocalStorageEnvironment,
  // fallow-ignore-next-line unused-type -- generic localStorage store types exported for upcoming consumers
  type LocalStorageStore,
  // fallow-ignore-next-line unused-type -- generic localStorage store types exported for upcoming consumers
  type LocalStorageStoreOptions,
} from "./local-storage/local-storage";
export {
  setThemeMode,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  transitionThemeMode,
  useTheme,
  // fallow-ignore-next-line unused-type -- public theme store types exported for upcoming consumers
  type ResolvedTheme,
  // fallow-ignore-next-line unused-type -- public theme store types exported for upcoming consumers
  type ThemeMode,
} from "./theme/theme";
export { useIsMounted } from "./use-is-mounted/use-is-mounted";
export { useIsMobile } from "./use-mobile/use-mobile";
export {
  isPlainPrimaryClick,
  updateNativeSearchParams,
  useNativeSearchParams,
} from "./use-native-search-params/use-native-search-params";
