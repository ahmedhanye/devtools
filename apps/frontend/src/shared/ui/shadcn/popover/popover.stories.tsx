import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { Button } from "../button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "./popover";

const meta = {
  title: "Shared/Shadcn/Popover",
  component: Popover,
} satisfies Meta<typeof Popover>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Popover>
      <PopoverTrigger
        render={<Button variant="outline">Open Popover</Button>}
      />
      <PopoverContent>
        <PopoverHeader>
          <PopoverTitle>Filter URLs</PopoverTitle>
          <PopoverDescription>
            Pick one or more audited URLs to compare.
          </PopoverDescription>
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Open Popover" });
    await userEvent.click(trigger);

    const body = within(canvasElement.ownerDocument.body);
    await waitFor(
      async () => {
        await expect(body.getByText("Filter URLs")).toBeVisible();
      },
      { timeout: 3000 },
    );

    await userEvent.keyboard("{Escape}");
    await waitFor(
      async () => {
        await expect(body.queryByText("Filter URLs")).not.toBeInTheDocument();
      },
      { timeout: 3000 },
    );
  },
};

export const FlushPadding: Story = {
  render: () => (
    <Popover>
      <PopoverTrigger render={<Button variant="outline">Flush</Button>} />
      <PopoverContent padding="none">
        <div className="p-2">Flush content</div>
      </PopoverContent>
    </Popover>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Flush" }));
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(
      async () => {
        await expect(body.getByText("Flush content")).toBeVisible();
      },
      { timeout: 3000 },
    );
  },
};
