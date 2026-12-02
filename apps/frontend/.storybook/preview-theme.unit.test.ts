import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPreviewTheme, resolvePreviewTheme } from "./preview-theme";

describe("resolvePreviewTheme", () => {
  it("defaults to light when globals and parameters are omitted", () => {
    expect(resolvePreviewTheme()).toBe("light");
    expect(resolvePreviewTheme({}, {})).toBe("light");
  });

  it("returns dark when globals.theme is dark", () => {
    expect(resolvePreviewTheme({ theme: "dark" }, {})).toBe("dark");
  });

  it("prefers parameters.themes.themeOverride over globals.theme", () => {
    expect(
      resolvePreviewTheme(
        { theme: "light" },
        { themes: { themeOverride: "dark" } },
      ),
    ).toBe("dark");
    expect(
      resolvePreviewTheme(
        { theme: "dark" },
        { themes: { themeOverride: "light" } },
      ),
    ).toBe("light");
  });
});

describe("applyPreviewTheme", () => {
  let rafCallback: FrameRequestCallback | null = null;

  beforeEach(() => {
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
    document.head.innerHTML = "";
    rafCallback = null;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallback = cb;
      return 1;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("adds .dark and sets colorScheme to dark when switching to dark", () => {
    applyPreviewTheme("dark");

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("removes .dark and sets colorScheme to light when switching to light", () => {
    document.documentElement.classList.add("dark");
    document.documentElement.style.colorScheme = "dark";

    applyPreviewTheme("light");

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("locks transitions for one animation frame when .dark changes", () => {
    applyPreviewTheme("dark");

    const lockStyle = document.head.querySelector(
      "style[data-storybook-theme-transition-lock]",
    );
    expect(lockStyle).not.toBeNull();
    expect(rafCallback).not.toBeNull();

    rafCallback?.(16);

    expect(
      document.head.querySelector(
        "style[data-storybook-theme-transition-lock]",
      ),
    ).toBeNull();
  });

  it("skips transition lock when suppressTransitions is false", () => {
    applyPreviewTheme("dark", { suppressTransitions: false });

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(
      document.head.querySelector(
        "style[data-storybook-theme-transition-lock]",
      ),
    ).toBeNull();
  });

  it("is a no-op when .dark and colorScheme already match", () => {
    document.documentElement.classList.add("dark");
    document.documentElement.style.colorScheme = "dark";

    applyPreviewTheme("dark");

    expect(
      document.head.querySelector(
        "style[data-storybook-theme-transition-lock]",
      ),
    ).toBeNull();
  });
});
