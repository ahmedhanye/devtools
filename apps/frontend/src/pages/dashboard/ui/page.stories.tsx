import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { StoryQueryProvider } from "#storybook/utils/story-query-provider";
import { DashboardPage } from "./page";

const meta = {
  title: "Pages/Dashboard/Page",
  component: DashboardPage,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <StoryQueryProvider
        handler={async () => Response.json({ runs: [], total: 0 })}
      >
        <div className="flex min-h-dvh flex-col p-4">
          <Story />
        </div>
      </StoryQueryProvider>
    ),
  ],
} satisfies Meta<typeof DashboardPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const OpenTriggerAuditSheet: Story = {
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
