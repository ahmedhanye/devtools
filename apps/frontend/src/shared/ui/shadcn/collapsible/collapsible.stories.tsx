import { expect, userEvent, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";

import { Button } from "../button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./collapsible";

const meta = preview.meta({
  title: "Shared/Shadcn/Collapsible",
  component: Collapsible,
  subcomponents: { CollapsibleContent, CollapsibleTrigger },
});

export const Default = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => (
    <Collapsible className="w-80 space-y-2">
      <CollapsibleTrigger render={<Button variant="outline" size="sm" />}>
        Toggle details
      </CollapsibleTrigger>
      <CollapsibleContent className="rounded-md border border-border px-3 py-2 text-xs">
        Expanded diagnostic details
      </CollapsibleContent>
    </Collapsible>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Toggle details" });
    await step("Verify collapsed initial state", async () => {
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
    });
    await step("Expand collapsible content", async () => {
      await userEvent.click(trigger);
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await expect(
        canvas.getByText("Expanded diagnostic details"),
      ).toBeVisible();
    });
  },
});

export const DefaultOpen = meta.story({
  render: () => (
    <Collapsible defaultOpen className="w-80 space-y-2">
      <CollapsibleTrigger render={<Button variant="outline" size="sm" />}>
        Hide details
      </CollapsibleTrigger>
      <CollapsibleContent className="rounded-md border border-border px-3 py-2 text-xs">
        Visible on initial render
      </CollapsibleContent>
    </Collapsible>
  ),
});
