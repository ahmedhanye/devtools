import { expect, userEvent, waitFor, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";

import { Button } from "../button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "./popover";

const meta = preview.meta({
  title: "Shared/Shadcn/Popover",
  component: Popover,
  subcomponents: {
    PopoverContent,
    PopoverDescription,
    PopoverHeader,
    PopoverTitle,
    PopoverTrigger,
  },
});

export const Default = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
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
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Open Popover" });

    await step("Open popover", async () => {
      await userEvent.click(trigger);
      await waitFor(
        async () => {
          await expect(body.getByText("Filter URLs")).toBeVisible();
        },
        { timeout: 3000 },
      );
    });

    await step("Dismiss popover with Escape", async () => {
      await userEvent.keyboard("{Escape}");
      await waitFor(
        async () => {
          await expect(body.queryByText("Filter URLs")).not.toBeInTheDocument();
        },
        { timeout: 3000 },
      );
    });
  },
});

export const Open = meta.story({
  render: () => (
    <Popover defaultOpen>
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
});

export const FlushPadding = meta.story({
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
});
