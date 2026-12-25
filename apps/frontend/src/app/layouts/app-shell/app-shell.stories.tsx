import { useEffect } from "react";
import type * as React from "react";
import { chromaticDisableSnapshot, responsiveModes } from "#storybook/modes";
import preview from "#storybook/preview";
import {
  type StoryFetchHandler,
  StoryQueryProvider,
} from "#storybook/utils/story-query-provider";
import { setThemeMode, THEME_STORAGE_KEY } from "@/shared/lib";
import { AppShell } from "./app-shell";
import { expect, userEvent, waitFor, within } from "storybook/test";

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

function ShellStorageGuard({
  theme,
  children,
}: {
  theme: "light" | "dark";
  children: React.ReactNode;
}) {
  useEffect(() => {
    const prevTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const prevSidebar = window.localStorage.getItem("sidebar_state");
    window.localStorage.removeItem("sidebar_state");
    setThemeMode(theme);
    return () => {
      if (prevSidebar === null) {
        window.localStorage.removeItem("sidebar_state");
      } else {
        window.localStorage.setItem("sidebar_state", prevSidebar);
      }
      if (prevTheme === null) {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(THEME_STORAGE_KEY, prevTheme);
      }
    };
  }, [theme]);

  return children;
}

const meta = preview.meta({
  title: "App/Layouts/AppShell",
  component: AppShell,
  args: { children: null },
  parameters: {
    layout: "fullscreen",
    nextjs: { appDirectory: true },
    chromatic: {
      modes: responsiveModes,
    },
  },
  decorators: [
    (Story, context) => {
      const nextTheme = context.globals.theme === "dark" ? "dark" : "light";
      return (
        <ShellStorageGuard theme={nextTheme}>
          <Story />
        </ShellStorageGuard>
      );
    },
  ],
});

export const Default = meta.story({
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
});

export const UnknownRouteAndSidebarToggle = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    docs: { story: { inline: false } },
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/lighthouse/settings" },
    },
  },
  render: () => (
    <ShellFetchMock>
      <AppShell>
        <div>Settings slot</div>
      </AppShell>
    </ShellFetchMock>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step("Render fallback breadcrumb for unknown route", async () => {
      await expect(canvas.getByText("Settings")).toBeInTheDocument();
    });
    await step("Toggle sidebar and verify persisted state", async () => {
      const toggle = canvas.getByRole("button", { name: /Toggle Sidebar/i });
      const body = within(canvasElement.ownerDocument.body);
      await userEvent.click(toggle);
      await waitFor(async () => {
        const persisted = window.localStorage.getItem("sidebar_state");
        const mobileSheet = body.queryByRole("dialog");
        await expect(persisted === "false" || mobileSheet !== null).toBe(true);
      });
    });
  },
});
