import { expect, userEvent, waitFor, within } from "storybook/test";

import { desktopModes } from "#storybook/modes";
import preview from "#storybook/preview";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "./select";

const THROTTLING_ITEMS = {
  simulate: "Simulate (Lantern)",
  devtools: "DevTools (CDP)",
  provided: "Provided (Unthrottled)",
} as const;

function renderThrottlingSelect() {
  return (
    <Select defaultValue="simulate" items={THROTTLING_ITEMS}>
      <SelectTrigger className="w-48" aria-label="Throttling method">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Throttling</SelectLabel>
          <SelectItem value="simulate">Simulate (Lantern)</SelectItem>
          <SelectItem value="devtools">DevTools (CDP)</SelectItem>
          <SelectSeparator />
          <SelectItem value="provided">Provided (Unthrottled)</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

const meta = preview.meta({
  title: "Shared/Shadcn/Select",
  component: Select,
  subcomponents: {
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectLabel,
    SelectSeparator,
    SelectTrigger,
    SelectValue,
  },
});

export const Default = meta.story({
  render: renderThrottlingSelect,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("combobox", {
      name: "Throttling method",
    });
    const body = within(canvasElement.ownerDocument.body);

    await step("Open menu and select DevTools option", async () => {
      await userEvent.click(trigger);
      const option = await body.findByRole("option", {
        name: "DevTools (CDP)",
      });
      await userEvent.click(option);
    });

    await step("Verify menu closes and value updates", async () => {
      await waitFor(
        async () => {
          await expect(body.queryByRole("listbox")).not.toBeInTheDocument();
        },
        { timeout: 3000 },
      );
      await expect(trigger).toHaveTextContent("DevTools (CDP)");
    });
  },
});

export const Open = meta.story({
  render: renderThrottlingSelect,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("combobox", {
      name: "Throttling method",
    });
    await userEvent.click(trigger);

    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByRole("option", { name: "DevTools (CDP)" }),
    ).toBeInTheDocument();
  },
});

export const PseudoStates = meta.story({
  parameters: {
    chromatic: { modes: desktopModes },
    pseudo: {
      hover: '[role="combobox"]',
      focusVisible: '[role="combobox"]',
    },
  },
  render: renderThrottlingSelect,
});
