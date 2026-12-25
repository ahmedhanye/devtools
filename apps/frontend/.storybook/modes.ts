export type ChromaticMode = {
  readonly theme: "light" | "dark";
  readonly viewport?: "mobile" | "desktop";
};

export const STORYBOOK_VIEWPORTS = {
  mobile: {
    name: "Mobile (390px)",
    styles: {
      width: "390px",
      height: "844px",
    },
    type: "mobile" as const,
  },
  desktop: {
    name: "Desktop (1280px)",
    styles: {
      width: "1280px",
      height: "720px",
    },
    type: "desktop" as const,
  },
};

export const allModes = {
  light: {
    theme: "light",
  },
  dark: {
    theme: "dark",
  },
  mobileLight: {
    theme: "light",
    viewport: "mobile",
  },
  mobileDark: {
    theme: "dark",
    viewport: "mobile",
  },
  desktopLight: {
    theme: "light",
    viewport: "desktop",
  },
  desktopDark: {
    theme: "dark",
    viewport: "desktop",
  },
} as const satisfies Record<string, ChromaticMode>;

/**
 * Chromatic modes for desktop-only suites (default inherited via `preview.ts`).
 */
export const themeModes = {
  light: allModes.light,
  dark: allModes.dark,
} as const;

/**
 * Chromatic modes for responsive layout suites (mobile + desktop x light + dark).
 * Disables inherited `light`/`dark` modes from `preview.ts` to avoid mode stacking.
 */
export const responsiveModes = {
  light: { disable: true },
  dark: { disable: true },
  mobileLight: allModes.mobileLight,
  mobileDark: allModes.mobileDark,
  desktopLight: allModes.desktopLight,
  desktopDark: allModes.desktopDark,
} as const;

/**
 * Chromatic modes for desktop-only variants inside responsive or global suites.
 * Disables inherited `light`/`dark` and mobile modes to avoid mode stacking.
 */
export const desktopModes = {
  light: { disable: true },
  dark: { disable: true },
  mobileLight: { disable: true },
  mobileDark: { disable: true },
  desktopLight: allModes.desktopLight,
  desktopDark: allModes.desktopDark,
} as const;

/**
 * Disables Chromatic snapshots for duplicate-end-state interaction flows.
 */
export const chromaticDisableSnapshot = {
  disableSnapshot: true,
} as const;
