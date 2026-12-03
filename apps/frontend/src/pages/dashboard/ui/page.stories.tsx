import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { DashboardPage } from "./page";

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

export const Default: Story = {};
