import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";
import { Button } from "../button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";
import { expect, userEvent, waitFor, within } from "storybook/test";

const meta = preview.meta({
  title: "Shared/Shadcn/Tooltip",
  component: Tooltip,
  subcomponents: { TooltipContent, TooltipProvider, TooltipTrigger },
  decorators: [
    (Story) => (
      <TooltipProvider>
        <div className="p-8">
          <Story />
        </div>
      </TooltipProvider>
    ),
  ],
});

export const Default = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline">Hover me</Button>} />
      <TooltipContent>
        <p>Helpful tooltip information</p>
      </TooltipContent>
    </Tooltip>
  ),
});

export const Bottom = meta.story({
  render: () => (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="outline">Bottom Tooltip</Button>}
      />
      <TooltipContent side="bottom">
        <p>Positioned below the trigger</p>
      </TooltipContent>
    </Tooltip>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.hover(
      canvas.getByRole("button", { name: "Bottom Tooltip" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(
      async () => {
        await expect(
          body.getByText("Positioned below the trigger"),
        ).toBeVisible();
      },
      { timeout: 3000 },
    );
  },
});

export const InteractiveHover = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="outline">Interactive Hover Target</Button>}
      />
      <TooltipContent>
        <p>Interactive Tooltip Content</p>
      </TooltipContent>
    </Tooltip>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Interactive Hover Target",
    });

    await step("Open tooltip on hover", async () => {
      await userEvent.hover(trigger);
      await expect(
        await body.findByText("Interactive Tooltip Content"),
      ).toBeInTheDocument();
    });

    await step("Dismiss tooltip with Escape", async () => {
      await userEvent.keyboard("{Escape}");
      await waitFor(() =>
        expect(body.queryByRole("tooltip")).not.toBeInTheDocument(),
      );
    });
  },
});

export const InteractiveKeyboardFocus = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="outline">Keyboard Focus Target</Button>}
      />
      <TooltipContent>
        <p>Keyboard Tooltip Content</p>
      </TooltipContent>
    </Tooltip>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", {
      name: "Keyboard Focus Target",
    });

    await step("Open tooltip on focus", async () => {
      trigger.focus();
      await expect(trigger).toHaveFocus();
      await expect(
        await body.findByText("Keyboard Tooltip Content"),
      ).toBeInTheDocument();
    });

    await step("Dismiss tooltip with Escape", async () => {
      await userEvent.keyboard("{Escape}");
      await waitFor(() =>
        expect(body.queryByRole("tooltip")).not.toBeInTheDocument(),
      );
    });
  },
});

export const Open = meta.story({
  render: () => (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="outline">Interactive Hover Target</Button>}
      />
      <TooltipContent>
        <p>Interactive Tooltip Content</p>
      </TooltipContent>
    </Tooltip>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", {
      name: "Interactive Hover Target",
    });
    await userEvent.hover(trigger);
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByText("Interactive Tooltip Content"),
    ).toBeInTheDocument();
  },
});
