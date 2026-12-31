import { expect, fn, userEvent, within } from "storybook/test";

import { chromaticDisableSnapshot, desktopModes } from "#storybook/modes";
import preview from "#storybook/preview";

import { Label } from "../label";
import { Checkbox } from "./checkbox";

const meta = preview.meta({
  title: "Shared/Shadcn/Checkbox",
  component: Checkbox,
  args: {
    "aria-label": "Include performance category",
  },
});

export const Default = meta.story();

export const CheckedAndDisabled = meta.story({
  render: () => (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Checkbox id="chk-checked" defaultChecked />
        <Label htmlFor="chk-checked">Performance</Label>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id="chk-disabled" disabled />
        <Label htmlFor="chk-disabled">Disabled</Label>
      </div>
    </div>
  ),
});

export const PseudoStates = meta.story({
  // Explicit element selector required: boolean focusVisible rewrites Tailwind v4 :has(:is(:focus-visible)) too broadly.
  parameters: {
    chromatic: { modes: desktopModes },
    pseudo: {
      hover: '[role="checkbox"]',
      focusVisible: '[role="checkbox"]',
    },
  },
  render: () => (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Checkbox id="chk-pseudo-unchecked" />
        <Label htmlFor="chk-pseudo-unchecked">Unchecked focus/hover</Label>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox id="chk-pseudo-checked" defaultChecked />
        <Label htmlFor="chk-pseudo-checked">Checked focus/hover</Label>
      </div>
    </div>
  ),
});

export const InteractiveToggle = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  args: {
    "aria-label": "Toggle category",
    onCheckedChange: fn(),
  },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);
    const checkbox = canvas.getByRole("checkbox", { name: "Toggle category" });
    await step("Toggle checkbox via pointer click", async () => {
      await expect(checkbox).not.toBeChecked();
      await userEvent.click(checkbox);
      await expect(checkbox).toBeChecked();
      await expect(args.onCheckedChange).toHaveBeenCalledTimes(1);
    });
  },
});
