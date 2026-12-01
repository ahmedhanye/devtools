import type * as React from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import {
  type StoryFetchHandler,
  StoryQueryProvider,
} from "#storybook/utils/story-query-provider";
import { setThemeMode, THEME_STORAGE_KEY } from "@/shared/lib";
import { AppShell } from "./app-shell";

const shellFetchHandler: StoryFetchHandler = async () =>
  new Response(
    JSON.stringify({
      active: true,
      job: {
        id: "job-shell-1",
        url: "https://shop.example.com/",
        formFactor: "mobile",
        throttlingMethod: "simulate",
        runs: 1,
        categories: ["performance"],
        status: "running",
        startedAt: "2026-11-22T02:00:00.000Z",
        completedAt: null,
        latestProgress: null,
        runId: null,
        error: null,
      },
    }),
    { status: 200 },
  );

function ShellFetchMock({ children }: { children: React.ReactNode }) {
  return (
    <StoryQueryProvider handler={shellFetchHandler}>
      {children}
    </StoryQueryProvider>
  );
}

const meta = {
  title: "App/Layouts/AppShell",
  component: AppShell,
  args: { children: null },
  parameters: {
    layout: "fullscreen",
    nextjs: { appDirectory: true },
  },
  decorators: [
    (Story, context) => {
      if (typeof document !== "undefined") {
        const isDark = context.globals.theme === "dark";
        document.cookie =
          "sidebar_state=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
        setThemeMode("system");
        window.localStorage.removeItem(THEME_STORAGE_KEY);
        document.documentElement.classList.toggle("dark", isDark);
        document.documentElement.style.colorScheme = isDark ? "dark" : "";
      }
      return <Story />;
    },
  ],
} satisfies Meta<typeof AppShell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const DashboardBreadcrumb: Story = {
  render: () => (
    <ShellFetchMock>
      <AppShell>
        <div>Dashboard slot</div>
      </AppShell>
    </ShellFetchMock>
  ),
  parameters: {
    nextjs: { appDirectory: true, navigation: { pathname: "/" } },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Dashboard slot")).toBeInTheDocument();
    await expect(
      await canvas.findByRole("link", {
        name: /Running Audit Job for shop\.example\.com\//i,
      }),
    ).toBeInTheDocument();
  },
};

export const LighthouseHistoryBreadcrumb: Story = {
  render: () => (
    <ShellFetchMock>
      <AppShell>
        <div>History slot</div>
      </AppShell>
    </ShellFetchMock>
  ),
  parameters: {
    nextjs: { appDirectory: true, navigation: { pathname: "/lighthouse" } },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Audit History")).toBeInTheDocument();
  },
};

export const LighthouseCompareBreadcrumb: Story = {
  render: () => (
    <ShellFetchMock>
      <AppShell>
        <div>Compare slot</div>
      </AppShell>
    </ShellFetchMock>
  ),
  parameters: {
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/lighthouse/compare" },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Compare Runs")).toBeInTheDocument();
  },
};

export const LighthouseRunBreadcrumb: Story = {
  render: () => (
    <ShellFetchMock>
      <AppShell>
        <div>Run slot</div>
      </AppShell>
    </ShellFetchMock>
  ),
  parameters: {
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/lighthouse/run" },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Audit Run")).toBeInTheDocument();
  },
};

export const UnknownRouteAndSidebarToggle: Story = {
  render: () => (
    <ShellFetchMock>
      <AppShell>
        <div>Settings slot</div>
      </AppShell>
    </ShellFetchMock>
  ),
  parameters: {
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/lighthouse/settings" },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Settings")).toBeInTheDocument();
    const toggle = canvas.getByRole("button", { name: /Toggle Sidebar/i });
    await userEvent.click(toggle);
    await expect(toggle).toBeInTheDocument();
  },
};

export const SingleSegmentUnknownRoute: Story = {
  render: () => (
    <ShellFetchMock>
      <AppShell>
        <div>Logs slot</div>
      </AppShell>
    </ShellFetchMock>
  ),
  parameters: {
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/logs" },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Logs")).toBeInTheDocument();
  },
};
