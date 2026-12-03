import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { setThemeMode, THEME_STORAGE_KEY } from "@/shared/lib";
import { ThemeSwitcher } from "./theme-switcher";

const meta = {
  title: "Features/ThemeSwitcher",
  component: ThemeSwitcher,
  decorators: [
    (Story, context) => {
      if (typeof window !== "undefined") {
        const isDark = context.globals.theme === "dark";
        setThemeMode("system");
        window.localStorage.removeItem(THEME_STORAGE_KEY);
        document.documentElement.classList.toggle("dark", isDark);
        document.documentElement.style.colorScheme = isDark ? "dark" : "light";
      }
      return <Story />;
    },
  ],
} satisfies Meta<typeof ThemeSwitcher>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Change theme" });
    await expect(trigger).toBeInTheDocument();

    await userEvent.click(trigger);

    const body = within(canvasElement.ownerDocument.body);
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

    await expect(document.documentElement.classList.contains("dark")).toBe(
      true,
    );
    await expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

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

    await expect(document.documentElement.classList.contains("dark")).toBe(
      false,
    );
    await expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");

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
  },
};

export const Open: Story = {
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
  },
};
