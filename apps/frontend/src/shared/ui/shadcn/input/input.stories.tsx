import { desktopModes } from "#storybook/modes";
import preview from "#storybook/preview";

import { Input } from "./input";

const meta = preview.meta({
  title: "Shared/Shadcn/Input",
  component: Input,
  argTypes: {
    type: {
      control: "select",
      options: ["text", "password", "email", "number", "search", "file"],
    },
    disabled: {
      control: "boolean",
    },
    placeholder: {
      control: "text",
    },
  },
  args: {
    placeholder: "Enter text...",
  },
});

export const Default = meta.story();

export const Disabled = meta.story({
  args: {
    disabled: true,
    placeholder: "Disabled input...",
  },
});

export const WithValue = meta.story({
  args: {
    "aria-label": "Text with value",
    defaultValue: "Pre-filled value",
  },
});

export const File = meta.story({
  args: {
    "aria-label": "Upload file",
    type: "file",
  },
});

export const PseudoStates = meta.story({
  parameters: {
    chromatic: { modes: desktopModes },
    pseudo: {
      hover: "input",
      focusVisible: "input",
    },
  },
  render: () => (
    <div className="flex max-w-sm flex-col gap-3">
      <Input aria-label="Default input" placeholder="Focused & hovered..." />
      <Input aria-label="Invalid input" aria-invalid placeholder="Invalid..." />
    </div>
  ),
});
