import { useLayoutEffect } from "react";
import type * as React from "react";
import { expect, fn, userEvent, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";
import { updateNativeSearchParams } from "@/shared/lib";

import { LighthouseHeader } from "./lighthouse-header";

const meta = preview.meta({
  title: "Entities/LighthouseRun/LighthouseHeader",
  component: LighthouseHeader,
  args: {
    activeView: "history",
    onNewAudit: fn(),
  },
});

export const Default = meta.story();

export const InteractiveNavigation = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step("Verify navigation links and New Audit callback", async () => {
      await expect(
        canvas.getByRole("link", { name: "History" }),
      ).toHaveAttribute("href", "/lighthouse");
      await expect(
        canvas.getByRole("link", { name: "Compare" }),
      ).toHaveAttribute("href", "/lighthouse/compare");
      await userEvent.click(canvas.getByRole("button", { name: "New Audit" }));
      await expect(args.onNewAudit).toHaveBeenCalledTimes(1);
    });
  },
});

function CompareActiveStory(
  args: React.ComponentProps<typeof LighthouseHeader>,
) {
  useLayoutEffect(() => {
    const prevHref = window.location.href;
    updateNativeSearchParams("?runs=r1,r2&baseline=r1", { replace: true });
    return () => {
      window.history.replaceState({}, "", prevHref);
    };
  }, []);
  return <LighthouseHeader {...args} />;
}

export const CompareActive = meta.story({
  parameters: {
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/lighthouse/compare" },
    },
  },
  args: {
    activeView: "compare",
    onNewAudit: fn(),
  },
  render: (args) => <CompareActiveStory {...args} />,
});

export const InteractiveCompareClearParams = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/lighthouse/compare" },
    },
  },
  args: {
    activeView: "compare",
    onNewAudit: fn(),
  },
  render: (args) => <CompareActiveStory {...args} />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step(
      "Clear query params when clicking active Compare link",
      async () => {
        await expect(canvas.getByText("Lighthouse")).toBeInTheDocument();
        await expect(window.location.search).toBe("?runs=r1,r2&baseline=r1");
        await userEvent.click(canvas.getByRole("link", { name: "Compare" }));
        await expect(window.location.search).toBe("");
      },
    );
  },
});
