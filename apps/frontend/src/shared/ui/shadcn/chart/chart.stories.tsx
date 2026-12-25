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

const LEGEND_PREVIEW_PAYLOAD = [
  { value: "score", dataKey: "score", color: "var(--color-chart-1)" },
  {
    value: "accessibility",
    dataKey: "accessibility",
    color: "var(--color-chart-2)",
  },
];

export const TooltipAndLegend = meta.story({
  render: () => (
    <ChartContainer
      config={CHART_CONFIG}
      className="aspect-auto h-40 w-full max-w-sm"
    >
      <div className="flex w-full flex-col items-start gap-3 p-2">
        <ChartTooltipContent
          active
          label="score"
          payload={TOOLTIP_PREVIEW_PAYLOAD}
        />
        <ChartLegendContent payload={LEGEND_PREVIEW_PAYLOAD} />
      </div>
    </ChartContainer>
  ),
});
