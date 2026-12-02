import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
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

const meta = {
  title: "Shared/Shadcn/DropdownMenu",
  component: DropdownMenu,
} satisfies Meta<typeof DropdownMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => {
    const onSelect = fn();
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="outline">Open Menu</Button>}
        />
        <DropdownMenuContent>
          <DropdownMenuGroup>
            <DropdownMenuLabel>Actions</DropdownMenuLabel>
            <DropdownMenuItem onClick={() => onSelect("refresh")}>
              Refresh
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={() => onSelect("delete")}
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  },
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

    await userEvent.keyboard("{Escape}");
    await waitFor(async () => {
      await expect(
        body.queryByRole("menuitem", { name: "Refresh" }),
      ).not.toBeInTheDocument();
    });
  },
};

export const Open: Story = {
  render: Default.render,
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
};

export const RadioGroupSelection: Story = {
  render: () => {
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
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Select Mode" });
    await userEvent.click(trigger);

    const body = within(canvasElement.ownerDocument.body);
    const darkOption = await body.findByRole("menuitemradio", { name: "Dark" });
    await expect(
      body.getByRole("menuitemradio", { name: "System" }),
    ).toHaveAttribute("aria-checked", "true");

    await userEvent.click(darkOption);
    await expect(darkOption).toHaveAttribute("aria-checked", "true");

    await userEvent.keyboard("{Escape}");
    await waitFor(async () => {
      await expect(
        body.queryByRole("menuitemradio", { name: "Dark" }),
      ).not.toBeInTheDocument();
    });
  },
};
