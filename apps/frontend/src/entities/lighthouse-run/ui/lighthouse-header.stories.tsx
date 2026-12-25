import { useEffect, useState } from "react";
import preview from "#storybook/preview";
import { updateNativeSearchParams } from "@/shared/lib";
import { LighthouseHeader } from "./lighthouse-header";
import { expect, fn, userEvent, within } from "storybook/test";

const meta = preview.meta({
  title: "Entities/LighthouseRun/LighthouseHeader",
  component: LighthouseHeader,
  args: {
    activeView: "history",
    onNewAudit: fn(),
  },
});

export const Default = meta.story({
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
  render: (args) => {
    const [prevHref] = useState(() => {
      const prev = window.location.href;
      updateNativeSearchParams("?runs=r1,r2&baseline=r1", { replace: true });
      return prev;
    });
    useEffect(() => {
      return () => {
        window.history.replaceState({}, "", prevHref);
      };
    }, [prevHref]);
    return <LighthouseHeader {...args} />;
  },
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
