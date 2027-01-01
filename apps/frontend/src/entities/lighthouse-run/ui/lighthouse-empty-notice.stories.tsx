import { AlertCircle } from "lucide-react";
import { expect, fn, userEvent, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";
import { Button } from "@/shared/ui";

import { LighthouseEmptyNotice } from "./lighthouse-empty-notice";

const retrySpy = fn();

const meta = preview.meta({
  title: "Entities/LighthouseRun/LighthouseEmptyNotice",
  component: LighthouseEmptyNotice,
  args: {
    icon: <AlertCircle />,
    title: "No Audit Runs",
    description: "Run an audit to inspect performance metrics.",
  },
});

export const Default = meta.story();

export const WithRetryAction = meta.story({
  args: {
    title: "Unable to load Audit Run",
    description: "Network error",
    action: (
      <Button type="button" variant="outline" onClick={retrySpy}>
        Retry
      </Button>
    ),
  },
});

export const InteractiveRetryAction = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  args: {
    title: "Unable to load Audit Run",
    description: "Network error",
    action: (
      <Button type="button" variant="outline" onClick={retrySpy}>
        Retry
      </Button>
    ),
  },
  play: async ({ canvasElement, step }) => {
    retrySpy.mockClear();
    const canvas = within(canvasElement);
    await step("Invoke Retry callback", async () => {
      await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
      await expect(retrySpy).toHaveBeenCalledTimes(1);
    });
  },
});
