import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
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

const meta = {
  title: "Shared/Shadcn/Command",
  component: Command,
} satisfies Meta<typeof Command>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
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
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByPlaceholderText("Filter URLs...");
    await userEvent.type(input, "nonexistent");
    await expect(canvas.getByText("No matching URL.")).toBeVisible();
    await userEvent.clear(input);
    await expect(canvas.getByText("example.com")).toBeVisible();
  },
};

export const InDialog: Story = {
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
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByText("Open History")).toBeVisible();
    const input = body.getByPlaceholderText("Search...");
    await userEvent.type(input, "missing");
    await expect(body.getByText("No matching command.")).toBeVisible();
    await userEvent.clear(input);
    await expect(body.getByText("Open History")).toBeVisible();
  },
};
