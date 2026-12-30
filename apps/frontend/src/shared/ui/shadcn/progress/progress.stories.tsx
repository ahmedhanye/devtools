import preview from "#storybook/preview";

import { Progress, ProgressLabel, ProgressValue } from "./progress";

const meta = preview.meta({
  title: "Shared/Shadcn/Progress",
  component: Progress,
  subcomponents: { ProgressLabel, ProgressValue },
  argTypes: {
    value: {
      control: { type: "range", min: 0, max: 100, step: 1 },
    },
  },
  args: { value: 67 },
});

export const Default = meta.story({
  render: (args) => (
    <Progress {...args} className="max-w-sm">
      <ProgressLabel>Analyzing audit batch</ProgressLabel>
      <ProgressValue />
    </Progress>
  ),
});

export const Complete = meta.story({
  args: { value: 100 },
  render: (args) => (
    <Progress {...args} className="max-w-sm">
      <ProgressLabel>Audit complete</ProgressLabel>
      <ProgressValue />
    </Progress>
  ),
});
