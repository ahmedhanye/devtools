import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Progress, ProgressLabel, ProgressValue } from "./progress";

const meta = {
  title: "Shared/Shadcn/Progress",
  component: Progress,
  args: { value: 0 },
} satisfies Meta<typeof Progress>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Progress value={67} className="max-w-sm">
      <ProgressLabel>Analyzing audit batch</ProgressLabel>
      <ProgressValue />
    </Progress>
  ),
};

export const Complete: Story = {
  render: () => (
    <Progress value={100} className="max-w-sm">
      <ProgressLabel>Audit complete</ProgressLabel>
      <ProgressValue />
    </Progress>
  ),
};
