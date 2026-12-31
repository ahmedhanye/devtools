"use client";

import * as React from "react";
import type * as RechartsPrimitive from "recharts";
import type { TooltipValueType } from "recharts";

import { cn } from "@/shared/lib";

import {
  formatTooltipValue,
  getPayloadConfigFromPayload,
  resolveIndicatorColor,
  resolveItemLookupKey,
  resolvePayloadKey,
  resolveTooltipTitle,
  type ChartConfig,
} from "./chart-helpers";

export type { ChartConfig };

const INITIAL_DIMENSION = { width: 320, height: 200 } as const;

const LazyResponsiveContainer = React.lazy(() =>
  import("recharts").then((mod) => ({
    default: mod.ResponsiveContainer,
  })),
);

type ChartContextProps = {
  config: ChartConfig;
};

const ChartContext = React.createContext<ChartContextProps | null>(null);

export function useChart() {
  const context = React.use(ChartContext);
  if (!context) {
    throw new Error("useChart must be used within a <ChartContainer />");
  }
  return context;
}

function ChartContainer({
  id,
  className,
  children,
  config,
  initialDimension = INITIAL_DIMENSION,
  ...props
}: React.ComponentProps<"div"> & {
  config: ChartConfig;
  children: React.ComponentProps<
    typeof RechartsPrimitive.ResponsiveContainer
  >["children"];
  initialDimension?: {
    width: number;
    height: number;
  };
}) {
  const uniqueId = React.useId();
  const chartId = `chart-${id ?? uniqueId.replace(/:/g, "")}`;
  const contextValue = React.useMemo(() => ({ config }), [config]);

  return (
    <ChartContext value={contextValue}>
      <div
        data-slot="chart"
        data-chart={chartId}
        className={cn(
          "flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border/50 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-dot[stroke='#fff']]:stroke-transparent [&_.recharts-layer]:outline-hidden [&_.recharts-polar-grid_[stroke='#ccc']]:stroke-border [&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted [&_.recharts-reference-line_[stroke='#ccc']]:stroke-border [&_.recharts-sector]:outline-hidden [&_.recharts-sector[stroke='#fff']]:stroke-transparent [&_.recharts-surface]:outline-hidden",
          className,
        )}
        {...props}
      >
        <React.Suspense fallback={null}>
          <LazyResponsiveContainer initialDimension={initialDimension}>
            {children}
          </LazyResponsiveContainer>
        </React.Suspense>
      </div>
    </ChartContext>
  );
}

type TooltipPayloadItem = NonNullable<
  RechartsPrimitive.DefaultTooltipContentProps<
    TooltipValueType,
    number | string
  >["payload"]
>[number];

type TooltipLabelFormatter = RechartsPrimitive.DefaultTooltipContentProps<
  TooltipValueType,
  number | string
>["labelFormatter"];

type TooltipFormatter = RechartsPrimitive.DefaultTooltipContentProps<
  TooltipValueType,
  number | string
>["formatter"];

function renderTooltipHeader(args: {
  hideLabel: boolean;
  payload: readonly TooltipPayloadItem[];
  label: unknown;
  labelKey?: string;
  labelFormatter?: TooltipLabelFormatter;
  labelClassName?: string;
  config: ChartConfig;
}) {
  const firstItem = args.payload[0];
  if (args.hideLabel || !firstItem) {
    return null;
  }
  const rawTitle = resolveTooltipTitle(
    args.config,
    firstItem,
    args.label,
    args.labelKey,
  );
  const content = args.labelFormatter
    ? args.labelFormatter(rawTitle, args.payload)
    : rawTitle;
  return content !== undefined && content !== null && content !== false ? (
    <div className={cn("font-medium", args.labelClassName)}>{content}</div>
  ) : null;
}

function TooltipItemIndicator({
  itemConfig,
  hideIndicator,
  indicator,
  indicatorColor,
  nestLabel,
}: {
  itemConfig: ChartConfig[string] | undefined;
  hideIndicator: boolean;
  indicator: "line" | "dot" | "dashed";
  indicatorColor: string | undefined;
  nestLabel: boolean;
}) {
  if (itemConfig?.icon) {
    return <itemConfig.icon />;
  }
  if (hideIndicator) {
    return null;
  }
  return (
    <div
      className={cn(
        "shrink-0 rounded-[2px] border-(--color-border) bg-(--color-bg)",
        {
          "size-2.5": indicator === "dot",
          "w-1": indicator === "line",
          "w-0 border-[1.5px] border-dashed bg-transparent":
            indicator === "dashed",
          "my-0.5": nestLabel && indicator === "dashed",
        },
      )}
      style={
        {
          "--color-bg": indicatorColor,
          "--color-border": indicatorColor,
        } as React.CSSProperties
      }
    />
  );
}

function TooltipItemValue({ value }: { value: TooltipPayloadItem["value"] }) {
  if (value == null) {
    return null;
  }
  const text = formatTooltipValue(value);
  return (
    <span className="font-mono font-medium text-foreground tabular-nums">
      {text}
    </span>
  );
}

const TOOLTIP_ROW_BASE_CLASS =
  "[&>svg]:text-muted-foreground flex w-full flex-wrap items-stretch gap-2 [&>svg]:h-2.5 [&>svg]:w-2.5";
const TOOLTIP_ROW_DOT_CLASS = cn(TOOLTIP_ROW_BASE_CLASS, "items-center");

function TooltipItemRowBody({
  item,
  itemConfig,
  indicator,
  indicatorColor,
  hideIndicator,
  nestLabel,
  tooltipLabel,
}: {
  item: TooltipPayloadItem;
  itemConfig: ChartConfig[string] | undefined;
  indicator: "line" | "dot" | "dashed";
  indicatorColor: string | undefined;
  hideIndicator: boolean;
  nestLabel: boolean;
  tooltipLabel: React.ReactNode;
}) {
  const displayLabel = itemConfig ? itemConfig.label : item.name;
  return (
    <>
      <TooltipItemIndicator
        itemConfig={itemConfig}
        hideIndicator={hideIndicator}
        indicator={indicator}
        indicatorColor={indicatorColor}
        nestLabel={nestLabel}
      />
      <div
        className={cn(
          "flex flex-1 justify-between leading-none",
          nestLabel ? "items-end" : "items-center",
        )}
      >
        <div className="grid gap-1.5">
          {nestLabel ? tooltipLabel : null}
          <span className="text-muted-foreground">{displayLabel}</span>
        </div>
        <TooltipItemValue value={item.value} />
      </div>
    </>
  );
}

function TooltipItemRow({
  item,
  index,
  config,
  nameKey,
  color,
  indicator,
  hideIndicator,
  nestLabel,
  tooltipLabel,
  formatter,
}: {
  item: TooltipPayloadItem;
  index: number;
  config: ChartConfig;
  nameKey?: string;
  color?: string;
  indicator: "line" | "dot" | "dashed";
  hideIndicator: boolean;
  nestLabel: boolean;
  tooltipLabel: React.ReactNode;
  formatter?: TooltipFormatter;
}) {
  const key = resolveItemLookupKey(nameKey, item);
  const itemConfig = getPayloadConfigFromPayload(config, item, key);
  const indicatorColor = resolveIndicatorColor(color, item, itemConfig);
  const rowClass =
    indicator === "dot" ? TOOLTIP_ROW_DOT_CLASS : TOOLTIP_ROW_BASE_CLASS;

  if (
    formatter &&
    item.value !== undefined &&
    item.name !== undefined &&
    item.name !== ""
  ) {
    type NonNullFormatter = NonNullable<TooltipFormatter>;
    const rowPayload: Parameters<NonNullFormatter>[4] = Array.isArray(
      item.payload,
    )
      ? (item.payload as Parameters<NonNullFormatter>[4])
      : [];
    return (
      <div className={rowClass}>
        {formatter(item.value, item.name, item, index, rowPayload)}
      </div>
    );
  }

  return (
    <div className={rowClass}>
      <TooltipItemRowBody
        item={item}
        itemConfig={itemConfig}
        indicator={indicator}
        indicatorColor={indicatorColor}
        hideIndicator={hideIndicator}
        nestLabel={nestLabel}
        tooltipLabel={tooltipLabel}
      />
    </div>
  );
}

function ChartTooltipContent({
  active,
  payload,
  className,
  indicator = "dot",
  hideLabel = false,
  hideIndicator = false,
  label,
  labelFormatter,
  labelClassName,
  formatter,
  color,
  nameKey,
  labelKey,
}: React.ComponentProps<typeof RechartsPrimitive.Tooltip> &
  React.ComponentProps<"div"> & {
    hideLabel?: boolean;
    hideIndicator?: boolean;
    indicator?: "line" | "dot" | "dashed";
    nameKey?: string;
    labelKey?: string;
  } & Omit<
    RechartsPrimitive.DefaultTooltipContentProps<
      TooltipValueType,
      number | string
    >,
    "accessibilityLayer"
  >) {
  const { config } = useChart();

  if (active !== true || payload === undefined || payload.length === 0) {
    return null;
  }

  const nestLabel = payload.length === 1 && indicator !== "dot";
  const tooltipLabel = renderTooltipHeader({
    hideLabel,
    payload,
    label,
    labelKey,
    labelFormatter,
    labelClassName,
    config,
  });

  const visibleItems = payload.filter((item) => item.type !== "none");

  return (
    <div
      className={cn(
        "grid min-w-32 items-start gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl",
        className,
      )}
    >
      {!nestLabel ? tooltipLabel : null}
      <div className="grid gap-1.5">
        {visibleItems.map((item, index) => (
          <TooltipItemRow
            key={resolvePayloadKey(item.dataKey ?? item.name)}
            item={item}
            index={index}
            config={config}
            nameKey={nameKey}
            color={color}
            indicator={indicator}
            hideIndicator={hideIndicator}
            nestLabel={nestLabel}
            tooltipLabel={tooltipLabel}
            formatter={formatter}
          />
        ))}
      </div>
    </div>
  );
}

function ChartLegendContent({
  className,
  hideIcon = false,
  payload,
  // oxlint-disable-next-line typescript/no-deprecated -- mirrors Recharts DefaultLegendContentProps.verticalAlign passed by Legend
  verticalAlign = "bottom",
  nameKey,
}: React.ComponentProps<"div"> & {
  hideIcon?: boolean;
  nameKey?: string;
} & RechartsPrimitive.DefaultLegendContentProps) {
  const { config } = useChart();

  if (payload === undefined || payload.length === 0) {
    return null;
  }

  const visibleItems = payload.filter((item) => item.type !== "none");

  return (
    <div
      className={cn(
        "flex items-center justify-center gap-4",
        verticalAlign === "top" ? "pb-3" : "pt-3",
        className,
      )}
    >
      {visibleItems.map((item) => {
        const key = resolvePayloadKey(nameKey ?? item.dataKey);
        const itemConfig = getPayloadConfigFromPayload(config, item, key);
        const indicatorColor = item.color ?? itemConfig?.color;

        return (
          <div
            key={key}
            className="flex items-center gap-1.5 [&>svg]:h-3 [&>svg]:w-3 [&>svg]:text-muted-foreground"
          >
            {itemConfig?.icon && !hideIcon ? (
              <itemConfig.icon />
            ) : (
              <div
                className="size-2 shrink-0 rounded-[2px] bg-(--color-indicator)"
                style={
                  {
                    "--color-indicator": indicatorColor,
                  } as React.CSSProperties
                }
              />
            )}
            {itemConfig?.label}
          </div>
        );
      })}
    </div>
  );
}

export { ChartContainer, ChartTooltipContent, ChartLegendContent };
