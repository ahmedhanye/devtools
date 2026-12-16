import type { Decorator } from "@storybook/nextjs-vite";
import { type ReactNode, useEffect, useLayoutEffect } from "react";

export type PreviewTheme = "light" | "dark";

export interface ApplyPreviewThemeOptions {
  /**
   * Disables CSS transitions for a single frame when `.dark` changes so
   * background and foreground controls switch simultaneously without a flash.
   * Defaults to `true`.
   */
  suppressTransitions?: boolean;
}

const TRANSITION_LOCK_ATTR = "data-storybook-theme-transition-lock";
const TRANSITION_LOCK_CSS =
  "*,*::before,*::after{transition:none!important;animation-duration:0s!important;}";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeThemeValue(value: unknown): PreviewTheme | undefined {
  if (value === "dark" || value === "light") {
    return value;
  }
  return undefined;
}

/**
 * Resolves the active component preview theme from story parameters and globals.
 */
export function resolvePreviewTheme(
  globals?: Record<string, unknown>,
  parameters?: Record<string, unknown>,
): PreviewTheme {
  const themesParam = isRecord(parameters) ? parameters.themes : undefined;
  const override = isRecord(themesParam)
    ? normalizeThemeValue(themesParam.themeOverride)
    : undefined;
  if (override) {
    return override;
  }

  const globalTheme = isRecord(globals)
    ? normalizeThemeValue(globals.theme)
    : undefined;
  return globalTheme ?? "light";
}

/**
 * Applies `.dark` and `style.colorScheme` to `document.documentElement`
 * synchronously, optionally locking CSS transitions for one animation frame.
 */
export function applyPreviewTheme(
  theme: PreviewTheme,
  options?: ApplyPreviewThemeOptions,
): void {
  if (typeof document === "undefined") {
    return;
  }

  const root = document.documentElement;
  const isDark = theme === "dark";
  const currentlyDark = root.classList.contains("dark");
  const nextColorScheme: PreviewTheme = isDark ? "dark" : "light";

  if (currentlyDark === isDark && root.style.colorScheme === nextColorScheme) {
    return;
  }

  const shouldLockTransitions =
    options?.suppressTransitions !== false && currentlyDark !== isDark;

  if (!shouldLockTransitions) {
    root.classList.toggle("dark", isDark);
    root.style.colorScheme = nextColorScheme;
    return;
  }

  const style = document.createElement("style");
  style.setAttribute(TRANSITION_LOCK_ATTR, "");
  style.textContent = TRANSITION_LOCK_CSS;
  document.head.appendChild(style);

  root.classList.toggle("dark", isDark);
  root.style.colorScheme = nextColorScheme;

  if (typeof window !== "undefined") {
    window.getComputedStyle(root).getPropertyValue("opacity");
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        style.remove();
      });
      return;
    }
  }

  style.remove();
}

function PreviewThemeDecorator({
  theme,
  children,
}: {
  theme: PreviewTheme;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    applyPreviewTheme(theme);
  }, [theme]);

  useEffect(() => {
    // Re-sync after child mount effects (such as ThemeSwitcher's subscribeToTheme
    // in "system" mode) without interfering with subsequent in-story user clicks.
    applyPreviewTheme(theme, { suppressTransitions: false });
  }, [theme]);

  return children;
}

/**
 * Storybook decorator that keeps `html.dark` and `colorScheme` aligned with
 * `context.globals.theme` before browser paint.
 */
export const withPreviewTheme: Decorator = (Story, context) => {
  const theme = resolvePreviewTheme(context.globals, context.parameters);
  return (
    <PreviewThemeDecorator theme={theme}>
      <Story />
    </PreviewThemeDecorator>
  );
};
