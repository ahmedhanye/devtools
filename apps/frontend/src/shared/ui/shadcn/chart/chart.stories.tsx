import { Activity } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { expect, within } from "storybook/test";

import preview from "#storybook/preview";

import {
  type ChartConfig,
  ChartContainer,
  ChartLegendContent,
  ChartTooltipContent,
} from "./chart";

const SAMPLE_DATA = [
  { label: "Nov 18", score: 76 },
  { label: "Nov 19", score: 84 },
  { label: "Nov 20", score: 91 },
  { label: "Nov 21", score: 94 },
];

const CHART_CONFIG: ChartConfig = {
  score: {
    label: "Performance",
    color: "var(--color-chart-1)",
    icon: Activity,
  },
  accessibility: {
    label: "Accessibility",
    color: "var(--color-chart-2)",
  },
};

const meta = preview.meta({
  title: "Shared/Shadcn/Chart",
  component: ChartContainer,
  subcomponents: { ChartLegendContent, ChartTooltipContent },
  args: { config: CHART_CONFIG, children: null },
});

export const Default = meta.story({
  render: () => (
    <ChartContainer config={CHART_CONFIG} className="min-h-56 w-full max-w-lg">
      <AreaChart data={SAMPLE_DATA}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} />
        <YAxis domain={[0, 100]} tickLine={false} axisLine={false} />
        <Tooltip content={<ChartTooltipContent />} />
        <Legend content={<ChartLegendContent />} />
        <Area
          type="monotone"
          dataKey="score"
          stroke="var(--color-chart-1)"
          fill="var(--color-chart-1)"
          fillOpacity={0.2}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("application", {}, { timeout: 5000 }),
    ).toBeInTheDocument();
  },
});

const TOOLTIP_PREVIEW_PAYLOAD = [
  {
    graphicalItemId: "score-item",
    name: "score",
    dataKey: "score",
    value: 1234,
    color: "var(--color-chart-1)",
    payload: { score: "score" },
  },
  {
    graphicalItemId: "a11y-item",
    name: "accessibility",
    dataKey: "accessibility",
    value: "98%",
    color: "var(--color-chart-2)",
    payload: { accessibility: "accessibility" },
  },
];

const SINGLE_VARIANT_PAYLOAD = [
  {
    graphicalItemId: "a11y-single-item",
    name: "accessibility",
    dataKey: "accessibility",
    value: 96,
    color: "var(--color-chart-2)",
    payload: { accessibility: "accessibility" },
  },
];

const LEGEND_PREVIEW_PAYLOAD = [
  { value: "score", dataKey: "score", color: "var(--color-chart-1)" },
  {
    value: "accessibility",
    dataKey: "accessibility",
    color: "var(--color-chart-2)",
  },
];

function formatTooltipTitle(val: unknown) {
  const text =
    typeof val === "string" || typeof val === "number" ? String(val) : "";
  return <span>{`Run: ${text}`}</span>;
}

function formatCustomRow(value: unknown, name: unknown) {
  const nameText =
    typeof name === "string" || typeof name === "number" ? String(name) : "";
  const valText =
    typeof value === "string" || typeof value === "number" ? String(value) : "";
  return <span>{`${nameText}=${valText}`}</span>;
}

export const TooltipAndLegend = meta.story({
  render: () => (
    <ChartContainer
      config={CHART_CONFIG}
      className="aspect-auto w-full max-w-sm"
    >
      <div className="flex w-full flex-col items-start gap-3 p-2">
        <ChartTooltipContent
          active
          indicator="dot"
          label="score"
          payload={TOOLTIP_PREVIEW_PAYLOAD}
        />
        <ChartTooltipContent
          active
          indicator="line"
          label="accessibility"
          payload={SINGLE_VARIANT_PAYLOAD}
        />
        <ChartTooltipContent
          active
          indicator="dashed"
          labelKey="accessibility"
          nameKey="accessibility"
          labelFormatter={formatTooltipTitle}
          payload={SINGLE_VARIANT_PAYLOAD}
        />
        <ChartTooltipContent
          active
          hideIndicator
          label="score"
          payload={SINGLE_VARIANT_PAYLOAD}
        />
        <ChartTooltipContent
          active
          hideLabel
          hideIndicator
          formatter={formatCustomRow}
          payload={SINGLE_VARIANT_PAYLOAD}
        />
        <ChartLegendContent
          // oxlint-disable-next-line typescript/no-deprecated -- exercises ChartLegendContent top padding branch matching Recharts Legend prop
          verticalAlign="top"
          payload={LEGEND_PREVIEW_PAYLOAD}
        />
        <ChartLegendContent hideIcon payload={LEGEND_PREVIEW_PAYLOAD} />
      </div>
    </ChartContainer>
  ),
});
