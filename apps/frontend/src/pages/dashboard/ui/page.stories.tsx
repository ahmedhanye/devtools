import { expect, userEvent, waitFor, within } from "storybook/test";

import { chromaticDisableSnapshot, responsiveModes } from "#storybook/modes";
import preview from "#storybook/preview";
import {
  type StoryFetchHandler,
  StoryQueryProvider,
} from "#storybook/utils/story-query-provider";

import { DashboardPage } from "./page";

function createDashboardHandler(
  healthHandler: () => Promise<Response>,
): StoryFetchHandler {
  return async (url: string) => {
    if (url === "/api/health") {
      return healthHandler();
    }
    if (url === "/api/lighthouse/audits/active") {
      return Response.json({ active: false, job: null });
    }
    if (url.startsWith("/api/lighthouse/runs")) {
      return Response.json({ runs: [], total: 0, limit: 100, offset: 0 });
    }
    return new Response(null, { status: 404 });
  };
}

function createHealthResponse(status: "ok" | "degraded" | "error") {
  return Response.json({
    status,
    timestamp: "2026-04-01T12:00:00.000Z",
    uptime: 123.4,
    version: "0.1.0",
  });
}

function renderWithHealth(healthHandler: () => Promise<Response>) {
  return (
    <StoryQueryProvider handler={createDashboardHandler(healthHandler)}>
      <DashboardPage />
    </StoryQueryProvider>
  );
}

const meta = preview.meta({
  title: "Pages/Dashboard/DashboardPage",
  component: DashboardPage,
  parameters: {
    layout: "fullscreen",
    chromatic: {
      modes: responsiveModes,
    },
  },
  decorators: [
    (Story) => (
      <div className="flex min-h-dvh flex-col p-4">
        <Story />
      </div>
    ),
  ],
});

export const Default = meta.story({
  render: () => renderWithHealth(async () => createHealthResponse("ok")),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(async () => {
      await expect(canvas.getByText("Loopback Daemon Online")).toBeVisible();
    });
  },
});

export const DaemonDegraded = meta.story({
  parameters: {
    docs: { story: { inline: false } },
  },
  render: () => renderWithHealth(async () => createHealthResponse("degraded")),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(async () => {
      await expect(canvas.getByText("Loopback Daemon Degraded")).toBeVisible();
    });
  },
});

export const DaemonOffline = meta.story({
  parameters: {
    docs: { story: { inline: false } },
  },
  render: () =>
    renderWithHealth(async () => new Response(null, { status: 503 })),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(async () => {
      await expect(canvas.getByText("Loopback Daemon Offline")).toBeVisible();
    });
  },
});

export const OpenTriggerAuditSheet = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
  },
  render: () => renderWithHealth(async () => createHealthResponse("ok")),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await step("Open sheet from New Audit button and dismiss", async () => {
      await userEvent.click(canvas.getByRole("button", { name: /new audit/i }));
      await waitFor(async () => {
        await expect(
          body.getByRole("heading", { name: /new lighthouse audit/i }),
        ).toBeVisible();
      });
      await userEvent.keyboard("{Escape}");
      await waitFor(async () => {
        await expect(
          body.queryByRole("heading", { name: /new lighthouse audit/i }),
        ).not.toBeInTheDocument();
      });
    });

    await step("Open sheet from Configure Run button", async () => {
      const configureBtn = await canvas.findByRole("button", {
        name: /configure run/i,
      });
      await userEvent.click(configureBtn);
      await waitFor(async () => {
        await expect(
          body.getByRole("heading", { name: /new lighthouse audit/i }),
        ).toBeVisible();
      });
    });
  },
});
