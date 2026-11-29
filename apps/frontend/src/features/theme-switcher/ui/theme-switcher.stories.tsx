import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { setThemeMode, THEME_STORAGE_KEY } from "@/shared/lib";
import { ThemeSwitcher } from "./theme-switcher";

const meta: Meta<typeof ThemeSwitcher> = {
  title: "Features/ThemeSwitcher",
  component: ThemeSwitcher,
  tags: ["autodocs"],
  decorators: [
    (Story) => {
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
        document.documentElement.classList.remove("dark");
        document.documentElement.style.colorScheme = "";
        setThemeMode("system");
      }
      return <Story />;
    },
  ],
};

export default meta;
type Story = StoryObj<typeof ThemeSwitcher>;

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
