import { useEffect, useState } from "react";
import type * as React from "react";
import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";
import {
  type StoryFetchHandler,
  StoryQueryProvider,
} from "#storybook/utils/story-query-provider";
import { updateNativeSearchParams } from "@/shared/lib";
import { ActiveAuditJobIndicator } from "./active-audit-job-indicator";
import { expect, userEvent, within } from "storybook/test";

type FetchHandler = StoryFetchHandler;

function IndicatorProviders({
  handler,
  children,
}: {
  handler: FetchHandler;
  children: React.ReactNode;
}) {
  return <StoryQueryProvider handler={handler}>{children}</StoryQueryProvider>;
}

const runningHandler: FetchHandler = async () =>
  new Response(
    JSON.stringify({
      active: true,
      job: {
        id: "job-hdr-1",
        url: "https://shop.example.com/",
        formFactor: "mobile",
        throttlingMethod: "simulate",
        runs: 1,
        categories: ["performance"],
        status: "running",
        startedAt: "2026-11-22T02:00:00.000Z",
        completedAt: null,
        latestProgress: {
          jobId: "job-hdr-1",
          status: "running",
          stage: "analyzing",
          message: "Collecting traces",
          timestamp: "2026-11-22T02:00:05.000Z",
        },
        runId: null,
        error: null,
      },
    }),
    { status: 200 },
  );

const meta = preview.meta({
  title: "Features/Lighthouse/ActiveAuditJobIndicator",
  component: ActiveAuditJobIndicator,
});

export const Default = meta.story({
  render: () => (
    <IndicatorProviders handler={runningHandler}>
      <ActiveAuditJobIndicator />
    </IndicatorProviders>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step("Verify running job pill href and progress label", async () => {
      const pill = await canvas.findByRole("link", {
        name: /Running Audit Job for shop\.example\.com\//i,
      });
      await expect(pill).toHaveAttribute(
        "href",
        "/lighthouse/run?job=job-hdr-1",
      );
      await expect(pill).toHaveTextContent("Running · 80%");
    });
  },
});

export const SameRouteUpdatesNativeSearchParams = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    docs: { story: { inline: false } },
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/lighthouse/run" },
    },
  },
  render: () => {
    const [prevHref] = useState(() => {
      const prev = window.location.href;
      updateNativeSearchParams("?id=run-1", { replace: true });
      return prev;
    });
    useEffect(() => {
      return () => {
        window.history.replaceState({}, "", prevHref);
      };
    }, [prevHref]);
    return (
      <IndicatorProviders handler={runningHandler}>
        <ActiveAuditJobIndicator />
      </IndicatorProviders>
    );
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step(
      "Update same-route query params when pill is clicked",
      async () => {
        await expect(window.location.search).toBe("?id=run-1");
        const pill = await canvas.findByRole("link", {
          name: /Running Audit Job for shop\.example\.com\//i,
        });
        await userEvent.click(pill);
        await expect(window.location.search).toBe("?job=job-hdr-1");
      },
    );
  },
});
