import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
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

const meta = {
  title: "Pages/Dashboard/Page",
  component: DashboardPage,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="flex min-h-dvh flex-col p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DashboardPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => renderWithHealth(async () => createHealthResponse("ok")),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(async () => {
      await expect(canvas.getByText("Loopback Daemon Online")).toBeVisible();
    });
  },
};

export const DaemonDegraded: Story = {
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
};

export const DaemonOffline: Story = {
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
};

export const OpenTriggerAuditSheet: Story = {
  render: () => renderWithHealth(async () => createHealthResponse("ok")),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(document.body);
    await userEvent.click(canvas.getByRole("button", { name: /new audit/i }));
    await waitFor(async () => {
      await expect(
        body.getByRole("heading", { name: /new lighthouse audit/i }),
      ).toBeVisible();
    });
  },
};
