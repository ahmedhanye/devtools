import { useEffect } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";
import { setThemeMode, THEME_STORAGE_KEY } from "@/shared/lib";

import { ThemeSwitcher } from "./theme-switcher";

function applyGlobalTheme(isDark: boolean) {
  setThemeMode("system");
  window.localStorage.removeItem(THEME_STORAGE_KEY);
  document.documentElement.classList.toggle("dark", isDark);
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
}

function ThemeStoryGuard({
  isDark,
  children,
}: {
  isDark: boolean;
  children: React.ReactNode;
}) {
  useEffect(() => {
    applyGlobalTheme(isDark);
    return () => {
      applyGlobalTheme(isDark);
    };
  }, [isDark]);

  return children;
}

const meta = preview.meta({
  title: "Features/ThemeSwitcher",
  component: ThemeSwitcher,
  decorators: [
    (Story, context) => {
      const isDark = context.globals.theme === "dark";
      return (
        <ThemeStoryGuard isDark={isDark}>
          <Story />
        </ThemeStoryGuard>
      );
    },
  ],
});

export const Default = meta.story();

export const InteractiveThemeSwitching = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  play: async ({ canvasElement, globals, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Change theme" });
    const initialIsDark = globals.theme === "dark";

    await step("Switch theme from System to Dark", async () => {
      await expect(trigger).toBeInTheDocument();
      await userEvent.click(trigger);
      const systemOption = await body.findByRole("menuitemradio", {
        name: "System",
      });
      await expect(systemOption).toHaveAttribute("aria-checked", "true");

      const darkOption = body.getByRole("menuitemradio", { name: "Dark" });
      await userEvent.click(darkOption);
      await waitFor(async () => {
        await expect(
          body.queryByRole("menuitemradio", { name: "Dark" }),
        ).not.toBeInTheDocument();
      });
      // Wait for startViewTransition's async callback in top-level windows (Chromatic / iframe.html).
      await waitFor(
        async () => {
          await expect(
            document.documentElement.classList.contains("dark"),
          ).toBe(true);
          await expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe(
            "dark",
          );
        },
        { timeout: 3000 },
      );
    });

    await step("Switch theme to Light and verify checked radio", async () => {
      await userEvent.click(trigger);
      const lightOption = await body.findByRole("menuitemradio", {
        name: "Light",
      });
      await userEvent.click(lightOption);
      await waitFor(async () => {
        await expect(
          body.queryByRole("menuitemradio", { name: "Light" }),
        ).not.toBeInTheDocument();
      });
      await waitFor(
        async () => {
          await expect(
            document.documentElement.classList.contains("dark"),
          ).toBe(false);
          await expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe(
            "light",
          );
        },
        { timeout: 3000 },
      );

      await userEvent.click(trigger);
      await expect(
        await body.findByRole("menuitemradio", { name: "Light" }),
      ).toHaveAttribute("aria-checked", "true");
      await userEvent.keyboard("{Escape}");
      await waitFor(async () => {
        await expect(
          body.queryByRole("menuitemradio", { name: "Light" }),
        ).not.toBeInTheDocument();
      });
    });

    await step("Restore preview theme so snapshots match mode", async () => {
      applyGlobalTheme(initialIsDark);
    });
  },
});

export const Open = meta.story({
  // oxlint-disable-next-line devtools/no-chromatic-snapshot-on-play -- ThemeSwitcher owns internal DropdownMenu open state
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Change theme" });
    await userEvent.click(trigger);
    await waitFor(
      async () => {
        await expect(
          body.getByRole("menuitemradio", { name: "System" }),
        ).toBeVisible();
      },
      { timeout: 3000 },
    );
    if (canvasElement.ownerDocument.activeElement instanceof HTMLElement) {
      canvasElement.ownerDocument.activeElement.blur();
    }
  },
});
