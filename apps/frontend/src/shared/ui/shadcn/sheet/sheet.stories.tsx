import { expect, userEvent, waitFor, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";

import { Button } from "../button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "./sheet";

function renderInteractiveSheet() {
  return (
    <Sheet>
      <SheetTrigger
        render={<Button variant="outline">Open Sheet Interactive</Button>}
      />
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Interactive Sheet</SheetTitle>
          <SheetDescription>
            Interactive sheet testing description.
          </SheetDescription>
        </SheetHeader>
        <div className="p-4 text-sm text-muted-foreground">
          Interactive body content.
        </div>
        <SheetFooter>
          <SheetClose
            render={<Button variant="outline">Close Interactive</Button>}
          />
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

const meta = preview.meta({
  title: "Shared/Shadcn/Sheet",
  component: Sheet,
  subcomponents: {
    SheetClose,
    SheetContent,
    SheetDescription,
    SheetFooter,
    SheetHeader,
    SheetTitle,
    SheetTrigger,
  },
});

export const Default = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => (
    <Sheet>
      <SheetTrigger render={<Button variant="outline">Open Sheet</Button>} />
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Sheet Title</SheetTitle>
          <SheetDescription>
            This is a slide-out panel description.
          </SheetDescription>
        </SheetHeader>
        <div className="p-4 text-sm text-muted-foreground">
          Sheet body content goes here.
        </div>
        <SheetFooter>
          <SheetClose render={<Button variant="outline">Close</Button>} />
        </SheetFooter>
      </SheetContent>
    </Sheet>
  ),
});

export const LeftSide = meta.story({
  render: () => (
    <Sheet>
      <SheetTrigger
        render={<Button variant="outline">Open Left Sheet</Button>}
      />
      <SheetContent side="left">
        <SheetHeader>
          <SheetTitle>Navigation Menu</SheetTitle>
          <SheetDescription>
            Sheet positioned on the left side of the screen.
          </SheetDescription>
        </SheetHeader>
        <div className="p-4 text-sm text-muted-foreground">
          Left sheet content.
        </div>
      </SheetContent>
    </Sheet>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Open Left Sheet" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(
      async () => {
        await expect(
          body.getByRole("heading", { name: "Navigation Menu" }),
        ).toBeVisible();
      },
      { timeout: 3000 },
    );
  },
});

export const Bottom = meta.story({
  render: () => (
    <Sheet>
      <SheetTrigger
        render={<Button variant="outline">Open Bottom Sheet</Button>}
      />
      <SheetContent side="bottom">
        <SheetHeader>
          <SheetTitle>Bottom Sheet</SheetTitle>
          <SheetDescription>
            Sheet positioned at the bottom of the screen.
          </SheetDescription>
        </SheetHeader>
        <div className="p-4 text-sm text-muted-foreground">
          Bottom sheet content.
        </div>
      </SheetContent>
    </Sheet>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Open Bottom Sheet" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(
      async () => {
        await expect(
          body.getByRole("heading", { name: "Bottom Sheet" }),
        ).toBeVisible();
      },
      { timeout: 3000 },
    );
  },
});

export const InteractiveOpenAndClose = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: renderInteractiveSheet,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Open Sheet Interactive",
    });

    await step("Open sheet and close via button", async () => {
      await userEvent.click(trigger);
      const heading = await body.findByRole("heading", {
        name: "Interactive Sheet",
      });
      await expect(heading).toBeInTheDocument();
      const closeButton = body.getByRole("button", {
        name: "Close Interactive",
      });
      await userEvent.click(closeButton);
      await waitFor(async () => {
        await expect(
          body.queryByRole("heading", { name: "Interactive Sheet" }),
        ).not.toBeInTheDocument();
      });
    });

    await step(
      "Reopen, dismiss with Escape, and restore focus to trigger",
      async () => {
        await userEvent.click(trigger);
        await expect(
          await body.findByRole("heading", { name: "Interactive Sheet" }),
        ).toBeInTheDocument();
        await userEvent.keyboard("{Escape}");
        await waitFor(async () => {
          await expect(
            body.queryByRole("heading", { name: "Interactive Sheet" }),
          ).not.toBeInTheDocument();
        });
        await waitFor(async () => {
          await expect(trigger).toHaveFocus();
        });
      },
    );
  },
});

export const Open = meta.story({
  render: renderInteractiveSheet,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Open Sheet Interactive" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByRole("heading", { name: "Interactive Sheet" }),
    ).toBeInTheDocument();
  },
});
