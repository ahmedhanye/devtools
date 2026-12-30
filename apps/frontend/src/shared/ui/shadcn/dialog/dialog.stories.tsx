import { expect, userEvent, waitFor, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";

import { Button } from "../button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";

function renderDialog() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline">Open Dialog</Button>} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirm Action</DialogTitle>
          <DialogDescription>
            Review details before continuing.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter showCloseButton>
          <DialogClose render={<Button>Confirm</Button>} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const meta = preview.meta({
  title: "Shared/Shadcn/Dialog",
  component: Dialog,
  subcomponents: {
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
  },
});

export const Default = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: renderDialog,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Open Dialog" });

    await step("Open dialog and verify focus moves inside", async () => {
      await userEvent.click(trigger);
      await waitFor(
        async () => {
          await expect(
            body.getByRole("heading", { name: "Confirm Action" }),
          ).toBeVisible();
        },
        { timeout: 3000 },
      );
      const dialog = body.getByRole("dialog");
      await expect(
        dialog.contains(canvasElement.ownerDocument.activeElement),
      ).toBe(true);
    });

    await step("Dismiss with Escape and return focus to trigger", async () => {
      await userEvent.keyboard("{Escape}");
      await waitFor(
        async () => {
          await expect(
            body.queryByRole("heading", { name: "Confirm Action" }),
          ).not.toBeInTheDocument();
        },
        { timeout: 3000 },
      );
      await waitFor(async () => {
        await expect(trigger).toHaveFocus();
      });
    });
  },
});

export const Open = meta.story({
  render: renderDialog,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Open Dialog" }));

    const body = within(canvasElement.ownerDocument.body);
    await waitFor(
      async () => {
        await expect(
          body.getByRole("heading", { name: "Confirm Action" }),
        ).toBeVisible();
      },
      { timeout: 3000 },
    );
  },
});
