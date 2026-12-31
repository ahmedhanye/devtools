import { expect, userEvent, within } from "storybook/test";

import preview from "#storybook/preview";

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "./command";

const meta = preview.meta({
  title: "Shared/Shadcn/Command",
  component: Command,
  subcomponents: {
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    CommandSeparator,
    CommandShortcut,
  },
});

export const Default = meta.story({
  render: () => (
    <Command className="max-w-xs rounded-lg border shadow-md">
      <CommandInput placeholder="Filter URLs..." />
      <CommandList>
        <CommandEmpty>No matching URL.</CommandEmpty>
        <CommandGroup heading="URLs">
          <CommandItem>
            example.com
            <CommandShortcut>⌘1</CommandShortcut>
          </CommandItem>
          <CommandSeparator />
          <CommandItem>localhost:3000</CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByPlaceholderText("Filter URLs...");
    await step("Filter to empty state and restore", async () => {
      await userEvent.type(input, "nonexistent");
      await expect(canvas.getByText("No matching URL.")).toBeVisible();
      await userEvent.clear(input);
      await expect(canvas.getByText("example.com")).toBeVisible();
    });
  },
});

export const InDialog = meta.story({
  render: () => (
    <CommandDialog open>
      <Command>
        <CommandInput placeholder="Search..." />
        <CommandList>
          <CommandEmpty>No matching command.</CommandEmpty>
          <CommandGroup heading="Quick">
            <CommandItem>Open History</CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  ),
  play: async ({ canvasElement, step }) => {
    const body = within(canvasElement.ownerDocument.body);
    await step("Filter inside command dialog", async () => {
      await expect(await body.findByText("Open History")).toBeVisible();
      const input = body.getByPlaceholderText("Search...");
      await userEvent.type(input, "missing");
      await expect(body.getByText("No matching command.")).toBeVisible();
      await userEvent.clear(input);
      await expect(body.getByText("Open History")).toBeVisible();
    });
  },
});
