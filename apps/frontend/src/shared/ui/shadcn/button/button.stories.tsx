import { expect, fn, userEvent, within } from "storybook/test";

import { chromaticDisableSnapshot, desktopModes } from "#storybook/modes";
import preview from "#storybook/preview";

import { Button } from "./button";

const meta = preview.meta({
  title: "Shared/Shadcn/Button",
  component: Button,
  argTypes: {
    variant: {
      control: "select",
      options: [
        "default",
        "outline",
        "secondary",
        "ghost",
        "destructive",
        "link",
      ],
    },
    size: {
      control: "select",
      options: [
        "default",
        "xs",
        "sm",
        "lg",
        "icon",
        "icon-xs",
        "icon-sm",
        "icon-lg",
      ],
    },
    disabled: {
      control: "boolean",
    },
  },
  args: {
    variant: "default",
    size: "default",
    children: "Button",
  },
});

export const Default = meta.story();

export const Secondary = meta.story({
  args: {
    variant: "secondary",
    children: "Secondary Button",
  },
});

export const Outline = meta.story({
  args: {
    variant: "outline",
    children: "Outline Button",
  },
});

export const Destructive = meta.story({
  args: {
    variant: "destructive",
    children: "Destructive Button",
  },
});

export const Small = meta.story({
  args: {
    size: "sm",
    children: "Small Button",
  },
});

export const Disabled = meta.story({
  args: {
    disabled: true,
    children: "Disabled Button",
  },
});

export const PseudoStates = meta.story({
  parameters: {
    chromatic: { modes: desktopModes },
    pseudo: {
      hover: "button",
      focusVisible: "button",
      active: "button",
    },
  },
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="default">Primary</Button>
      <Button variant="outline">Outline</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="destructive">Destructive</Button>
    </div>
  ),
});

export const ClickedWithKeyboardAndPointer = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  args: {
    children: "Interactive Button",
    onClick: fn(),
  },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "Interactive Button" });

    await step("Activate via pointer click", async () => {
      await expect(button).toBeInTheDocument();
      await userEvent.click(button);
      await expect(args.onClick).toHaveBeenCalledTimes(1);
    });

    await step("Activate via Enter and Space keys", async () => {
      button.focus();
      await userEvent.keyboard("{Enter}");
      await expect(args.onClick).toHaveBeenCalledTimes(2);
      await userEvent.keyboard(" ");
      await expect(args.onClick).toHaveBeenCalledTimes(3);
    });
  },
});
