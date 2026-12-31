/**
 * Shared frontend utilities and hydration-safe React hooks.
 *
 * @packageDocumentation
 */
export { cn } from "./cn/cn";
export {
  createLocalStorageStore,
  type LocalStorageStore,
} from "./local-storage/local-storage";
export {
  setThemeMode,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  transitionThemeMode,
  useTheme,
} from "./theme/theme";
export { useIsMounted } from "./use-is-mounted/use-is-mounted";
export { useIsMobile } from "./use-mobile/use-mobile";
export {
  isPlainPrimaryClick,
  updateNativeSearchParams,
  useNativeSearchParams,
} from "./use-native-search-params/use-native-search-params";
