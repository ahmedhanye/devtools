import type { LighthouseRunDetail } from "@devtools/lighthouse/schemas";
import type * as React from "react";
import { expect, fn, userEvent, within } from "storybook/test";

import { chromaticDisableSnapshot } from "#storybook/modes";
import preview from "#storybook/preview";
import {
  type StoryFetchHandler,
  StoryQueryProvider,
} from "#storybook/utils/story-query-provider";

import { RunInspectorSheet } from "./run-inspector-sheet";

type FetchHandler = StoryFetchHandler;

function InspectorProviders({
  handler,
  children,
}: {
  handler: FetchHandler;
  children: React.ReactNode;
}) {
  return <StoryQueryProvider handler={handler}>{children}</StoryQueryProvider>;
}

const SAMPLE_RUN_DETAIL: LighthouseRunDetail = {
  id: "run-inspect-1234",
  url: "https://shop.example.com/",
  finalUrl: "https://shop.example.com/",
  formFactor: "mobile",
  throttlingMethod: "simulate",
  performanceScore: 91,
  accessibilityScore: 96,
  bestPracticesScore: 94,
  seoScore: 98,
  lcpMs: 1950,
  cls: 0.04,
  tbtMs: 105,
  fcpMs: 990,
  siMs: 1600,
  ttfbMs: 210,
  durationMs: 4100,
  createdAt: "2026-11-22T01:45:00.000Z",
  hasHtmlReport: false,
  summary: {
    lcpElement: null,
    lcpPhases: null,
    clsCulprits: [],
    insights: [],
    failedAudits: [],
    runWarnings: [],
    runtimeError: null,
    medianMetadata: null,
  },
};

const summaryHandler: FetchHandler = async (url) => {
  if (url === "/api/lighthouse/runs/run-inspect-1234") {
    return new Response(JSON.stringify(SAMPLE_RUN_DETAIL), { status: 200 });
  }
  return new Response(null, { status: 404 });
};

const meta = preview.meta({
  title: "Features/Lighthouse/RunInspectorSheet",
  component: RunInspectorSheet,
  args: {
    runId: "run-inspect-1234",
    onOpenChange: fn(),
  },
  parameters: {
    nextjs: { appDirectory: true },
  },
});

export const Default = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: (args) => (
    <InspectorProviders handler={summaryHandler}>
      <RunInspectorSheet runId={args.runId} onOpenChange={args.onOpenChange} />
    </InspectorProviders>
  ),
  play: async ({ args, canvasElement, step }) => {
    const body = within(canvasElement.ownerDocument.body);
    await step("Verify links and switch to missing report tab", async () => {
      const fullPageLink = await body.findByRole("link", {
        name: "Open Full Page",
      });
      await expect(fullPageLink).toHaveAttribute(
        "href",
        "/lighthouse/run?id=run-inspect-1234",
      );
      await expect(
        body.getByRole("link", { name: "New Window" }),
      ).toHaveAttribute("href", "/lighthouse/run?id=run-inspect-1234");

      const reportTab = body.getByRole("tab", { name: "HTML Report" });
      await userEvent.click(reportTab);
      await expect(
        await body.findByText("HTML Report Artifact unavailable"),
      ).toBeInTheDocument();
      await expect(fullPageLink).toHaveAttribute(
        "href",
        "/lighthouse/run?id=run-inspect-1234&tab=report",
      );
    });

    await step("Open full page link triggers close callback", async () => {
      const fullPageLink = body.getByRole("link", { name: "Open Full Page" });
      await userEvent.click(fullPageLink);
      await expect(args.onOpenChange).toHaveBeenCalledWith(false);
    });
  },
});

export const Open = meta.story({
  render: (args) => (
    <InspectorProviders handler={summaryHandler}>
      <RunInspectorSheet runId={args.runId} onOpenChange={args.onOpenChange} />
    </InspectorProviders>
  ),
});

export const ErrorAndRetryRecovery = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    docs: { story: { inline: false } },
  },
  render: (args) => {
    let attempts = 0;
    const handler: FetchHandler = async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({
            error: { code: "NOT_FOUND", message: "Run missing temporarily" },
          }),
          { status: 404 },
        );
      }
      return new Response(JSON.stringify(SAMPLE_RUN_DETAIL), { status: 200 });
    };
    return (
      <InspectorProviders handler={handler}>
        <RunInspectorSheet
          runId={args.runId}
          onOpenChange={args.onOpenChange}
        />
      </InspectorProviders>
    );
  },
  play: async ({ args, canvasElement, step }) => {
    const body = within(canvasElement.ownerDocument.body);
    await step("Recover from initial 404 via Retry", async () => {
      await expect(
        await body.findByText("Unable to load Audit Run"),
      ).toBeInTheDocument();
      await userEvent.click(body.getByRole("button", { name: "Retry" }));
      await expect(
        await body.findByText("Category Scores"),
      ).toBeInTheDocument();
    });

    await step("Close sheet via Close button", async () => {
      await userEvent.click(body.getByRole("button", { name: "Close" }));
      await expect(args.onOpenChange).toHaveBeenCalledTimes(1);
      await expect(args.onOpenChange).toHaveBeenCalledWith(
        false,
        expect.objectContaining({ reason: "close-press" }),
      );
    });
  },
});
