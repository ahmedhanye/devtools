import preview from "#storybook/preview";

import { MetricDeltaBadge } from "./metric-delta-badge";

const meta = preview.meta({
  title: "Entities/LighthouseRun/MetricDeltaBadge",
  component: MetricDeltaBadge,
  argTypes: {
    delta: { control: "number" },
    higherIsBetter: { control: "boolean" },
    unit: { control: "text" },
  },
  args: {
    delta: 12,
    higherIsBetter: true,
    unit: " pts",
  },
});

export const Default = meta.story({
  render: (args) => (
    <div className="flex flex-wrap items-center gap-2">
      <MetricDeltaBadge {...args} />
      <MetricDeltaBadge delta={-8} higherIsBetter unit=" pts" />
      <MetricDeltaBadge delta={-350} higherIsBetter={false} unit=" ms" />
      <MetricDeltaBadge delta={420} higherIsBetter={false} unit=" ms" />
      <MetricDeltaBadge delta={0} higherIsBetter unit=" pts" />
      <MetricDeltaBadge delta={null} higherIsBetter />
    </div>
  ),
});
