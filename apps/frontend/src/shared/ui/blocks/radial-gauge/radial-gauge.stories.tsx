import preview from "#storybook/preview";

import { RadialGauge } from "./radial-gauge";

const meta = preview.meta({
  title: "Shared/Blocks/RadialGauge",
  component: RadialGauge,
  argTypes: {
    value: {
      control: { type: "range", min: 0, max: 100, step: 1 },
    },
    tone: {
      control: "select",
      options: ["success", "warning", "destructive", "neutral"],
    },
    size: {
      control: "select",
      options: ["sm", "md", "lg"],
    },
    showValue: {
      control: "boolean",
    },
  },
  args: {
    value: 96,
    tone: "success",
    size: "md",
    label: "Performance",
    showValue: true,
  },
});

export const Default = meta.story({
  render: (args) => (
    <div className="flex flex-wrap items-end gap-6">
      <RadialGauge {...args} />
      <RadialGauge value={74} tone="warning" size="md" label="Medium" />
      <RadialGauge value={42} tone="destructive" size="lg" label="Large" />
      <RadialGauge value={null} tone="neutral" size="md" label="Unavailable" />
      <RadialGauge value={80} maxValue={0} showValue={false} />
    </div>
  ),
});
