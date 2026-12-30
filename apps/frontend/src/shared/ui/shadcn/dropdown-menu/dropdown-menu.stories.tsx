import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";

import { Button } from "../button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";

function ActionMenu({ onSelect }: { onSelect: (action: string) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline">Open Menu</Button>}
      />
      <DropdownMenuContent>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Actions</DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => {
              onSelect("refresh");
            }}
          >
            Refresh
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => {
              onSelect("delete");
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const meta = preview.meta({
  title: "Shared/Shadcn/DropdownMenu",
  component: DropdownMenu,
  subcomponents: {
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
  },
});

export const Default = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => <ActionMenu onSelect={fn()} />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Open Menu" });

    await step("Open menu and navigate with arrow keys", async () => {
      await userEvent.click(trigger);
      const refreshItem = await body.findByRole("menuitem", {
        name: "Refresh",
      });
      await waitFor(
        async () => {
          await expect(refreshItem).toBeVisible();
        },
        { timeout: 3000 },
      );
      const deleteItem = body.getByRole("menuitem", { name: "Delete" });
      await userEvent.keyboard("{ArrowDown}");
      await waitFor(
        async () => {
          await expect(refreshItem).toHaveFocus();
        },
        { timeout: 3000 },
      );
      await userEvent.keyboard("{ArrowDown}");
      await waitFor(
        async () => {
          await expect(deleteItem).toHaveFocus();
        },
        { timeout: 3000 },
      );
    });

    await step("Activate item and verify menu closes", async () => {
      const refreshItem = body.getByRole("menuitem", { name: "Refresh" });
      await userEvent.click(refreshItem);
      await waitFor(async () => {
        await expect(
          body.queryByRole("menuitem", { name: "Refresh" }),
        ).not.toBeInTheDocument();
      });
    });
  },
});

export const Open = meta.story({
  render: () => <ActionMenu onSelect={fn()} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Open Menu" });
    await userEvent.click(trigger);

    const body = within(canvasElement.ownerDocument.body);
    await waitFor(
      async () => {
        await expect(
          body.getByRole("menuitem", { name: "Refresh" }),
        ).toBeVisible();
      },
      { timeout: 3000 },
    );
  },
});

function RadioGroupSelectionStory() {
  const [value, setValue] = useState("system");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline">Select Mode</Button>}
      />
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={value} onValueChange={setValue}>
          <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const RadioGroupSelection = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => <RadioGroupSelectionStory />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Select Mode" });

    await step("Select Dark radio option", async () => {
      await userEvent.click(trigger);
      const darkOption = await body.findByRole("menuitemradio", {
        name: "Dark",
      });
      await expect(
        body.getByRole("menuitemradio", { name: "System" }),
      ).toHaveAttribute("aria-checked", "true");
      await userEvent.click(darkOption);
      await expect(darkOption).toHaveAttribute("aria-checked", "true");
    });

    await step("Dismiss menu with Escape", async () => {
      await userEvent.keyboard("{Escape}");
      await waitFor(async () => {
        await expect(
          body.queryByRole("menuitemradio", { name: "Dark" }),
        ).not.toBeInTheDocument();
      });
    });
  },
});
