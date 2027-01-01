import { useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";

import { OptionSelect } from "./option-select";

const ITEMS = {
  all: "All Options",
  fast: "Fast Mode",
  strict: "Strict Mode",
};

const OPTIONS = [
  { value: "all", label: "All Options" },
  { value: "fast", label: "Fast Mode" },
  { value: "strict", label: "Strict Mode" },
];

function OptionSelectHarness({ withLabel }: { withLabel: boolean }) {
  const [val, setVal] = useState("all");
  return (
    <OptionSelect
      id={withLabel ? "mode-select" : undefined}
      label={withLabel ? "Mode" : undefined}
      ariaLabel={withLabel ? undefined : "Select mode"}
      value={val}
      items={ITEMS}
      options={OPTIONS}
      onValueChange={(next) => {
        if (next !== null && next.length > 0) setVal(next);
      }}
      triggerClassName="w-48"
    />
  );
}

const meta = preview.meta({
  title: "Shared/Blocks/OptionSelect",
  component: OptionSelect,
  args: {
    id: "default-mode",
    label: "Mode",
    value: "all",
    items: ITEMS,
    options: OPTIONS,
    triggerClassName: "w-48",
    onValueChange: () => {},
  },
});

export const Default = meta.story({
  render: () => (
    <div className="flex flex-col gap-4">
      <OptionSelectHarness withLabel />
      <OptionSelectHarness withLabel={false} />
    </div>
  ),
});

export const InteractiveSelection = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => (
    <div className="flex flex-col gap-4">
      <OptionSelectHarness withLabel />
      <OptionSelectHarness withLabel={false} />
    </div>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const comboboxes = canvas.getAllByRole("combobox");
    const first = comboboxes[0];
    if (!first) throw new Error("Expected combobox");

    await step("Select Fast Mode from labeled dropdown", async () => {
      await userEvent.click(first);
      await userEvent.click(
        await body.findByRole("option", { name: "Fast Mode" }),
      );
      await waitFor(async () => {
        await expect(body.queryByRole("listbox")).not.toBeInTheDocument();
      });
      await expect(first).toHaveTextContent("Fast Mode");
    });
  },
});
