import { create, type ThemeVars } from "storybook/theming";

export type ShellTheme = "light" | "dark";

export const SHELL_THEME_STORAGE_KEY = "devtools-storybook-shell-theme";
export const SHELL_THEME_CHANGE_EVENT = "devtools/shell-theme-change";

const SHELL_BRAND_CONFIG = {
  brandTitle: "DevTools UI",
  brandUrl: "/",
  brandTarget: "_self",
} as const;

const SHELL_THEMES: Record<ShellTheme, ThemeVars> = {
  light: create({
    base: "light",
    ...SHELL_BRAND_CONFIG,
  }),
  dark: create({
    base: "dark",
    ...SHELL_BRAND_CONFIG,
  }),
};

function readStoredShellTheme(): ShellTheme | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const stored = window.localStorage.getItem(SHELL_THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") {
      return stored;
    }
  } catch {
    return null;
  }

  return null;
}

function getPreferredShellTheme(): ShellTheme {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return "light";
  }

  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function isShellTheme(value: unknown): value is ShellTheme {
  return value === "light" || value === "dark";
}

export function getShellTheme(mode: ShellTheme): ThemeVars {
  return SHELL_THEMES[mode];
}

export function resolveShellTheme(): ShellTheme {
  return readStoredShellTheme() ?? getPreferredShellTheme();
}

export function writeStoredShellTheme(mode: ShellTheme): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(SHELL_THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage failures in restricted browser contexts.
  }
}

export function subscribeSystemShellTheme(
  onChange: (mode: ShellTheme) => void,
): () => void {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return () => {};
  }

  const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handleChange = (event: MediaQueryListEvent) => {
    if (readStoredShellTheme() !== null) {
      return;
    }
    onChange(event.matches ? "dark" : "light");
  };

  mediaQuery.addEventListener("change", handleChange);
  return () => {
    mediaQuery.removeEventListener("change", handleChange);
  };
}

export function subscribeStoredShellTheme(
  onChange: (mode: ShellTheme) => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key !== SHELL_THEME_STORAGE_KEY) {
      return;
    }
    onChange(
      isShellTheme(event.newValue) ? event.newValue : resolveShellTheme(),
    );
  };

  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener("storage", handleStorage);
  };
}
