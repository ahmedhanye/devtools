import { desktopModes } from "#storybook/modes";
import preview from "#storybook/preview";

import { Textarea } from "./textarea";

const meta = preview.meta({
  title: "Shared/Shadcn/Textarea",
  component: Textarea,
  argTypes: {
    disabled: { control: "boolean" },
    placeholder: { control: "text" },
  },
  args: {
    placeholder: "Enter diagnostic notes...",
  },
});

export const Default = meta.story();

export const PseudoStates = meta.story({
  parameters: {
    chromatic: { modes: desktopModes },
    pseudo: {
      hover: "textarea",
      focusVisible: "textarea",
    },
  },
  render: () => (
    <div className="flex max-w-sm flex-col gap-3">
      <Textarea
        aria-label="Diagnostic notes"
        placeholder="Focused & hovered..."
      />
      <Textarea
        aria-label="Invalid notes"
        aria-invalid
        placeholder="Invalid notes..."
      />
    </div>
  ),
});
