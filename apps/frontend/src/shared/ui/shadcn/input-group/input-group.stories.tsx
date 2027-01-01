import { Search } from "lucide-react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupText,
  InputGroupTextarea,
} from "./input-group";

const meta = preview.meta({
  title: "Shared/Shadcn/InputGroup",
  component: InputGroup,
  subcomponents: {
    InputGroupAddon,
    InputGroupButton,
    InputGroupInput,
    InputGroupText,
    InputGroupTextarea,
  },
});

function InputGroupDefaultStory() {
  const [value, setValue] = useState("https://example.com");
  return (
    <div className="flex max-w-sm flex-col gap-3">
      <InputGroup>
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
          }}
          placeholder="Search URL..."
          aria-label="Search URL"
        />
        <InputGroupAddon align="inline-end">
          <InputGroupText>ms</InputGroupText>
          <InputGroupButton
            onClick={() => {
              setValue("");
            }}
          >
            Clear
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <InputGroup>
        <InputGroupTextarea placeholder="Notes..." aria-label="Notes" />
      </InputGroup>
    </div>
  );
}

export const Default = meta.story({
  render: () => <InputGroupDefaultStory />,
});

export const InteractiveClear = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => <InputGroupDefaultStory />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByRole("textbox", { name: "Search URL" });
    await step("Clear input via addon button", async () => {
      await expect(input).toHaveValue("https://example.com");
      await userEvent.click(canvas.getByRole("button", { name: "Clear" }));
      await expect(input).toHaveValue("");
    });
  },
});

function renderTextareaWithAddon() {
  return (
    <div className="flex max-w-sm flex-col gap-3">
      <InputGroup>
        <InputGroupAddon align="block-start">
          <InputGroupText>Notes</InputGroupText>
        </InputGroupAddon>
        <InputGroupTextarea
          placeholder="Write audit notes..."
          aria-label="Audit notes"
        />
        <InputGroupAddon align="block-end">
          <InputGroupText>Markdown</InputGroupText>
          <InputGroupButton className="ms-auto">Save</InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

export const TextareaWithAddon = meta.story({
  render: renderTextareaWithAddon,
});

export const InteractiveLabelFocus = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: renderTextareaWithAddon,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const textarea = canvas.getByRole("textbox", { name: "Audit notes" });
    await step("Focus textarea by clicking block-start label", async () => {
      await userEvent.click(canvas.getByText("Notes"));
      await expect(textarea).toHaveFocus();
    });
  },
});
