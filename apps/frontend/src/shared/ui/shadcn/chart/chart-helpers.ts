import type * as React from "react";

export type ChartConfig = Record<
  string,
  {
    label?: React.ReactNode;
    icon?: React.ComponentType;
    color?: string;
  }
>;

export interface ChartPayloadLike {
  name?: string | number;
  dataKey?: unknown;
  color?: string;
  payload?: unknown;
}

export function resolvePayloadKey(rawKey: unknown): string {
  if (typeof rawKey === "string" || typeof rawKey === "number") {
    return String(rawKey);
  }
  return "value";
}

export function readStringField(
  source: unknown,
  key: string,
): string | undefined {
  if (typeof source !== "object" || source === null || !(key in source)) {
    return undefined;
  }
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

export function getPayloadConfigFromPayload(
  config: ChartConfig,
  payload: object,
  key: string,
): ChartConfig[string] | undefined {
  const nested =
    "payload" in payload
      ? (payload as { payload?: unknown }).payload
      : undefined;
  const labelKey =
    readStringField(payload, key) ?? readStringField(nested, key) ?? key;
  return config[labelKey] ?? config[key];
}

export function resolveItemLookupKey(
  explicitKey: string | undefined,
  item: ChartPayloadLike,
): string {
  if (explicitKey !== undefined && explicitKey.length > 0) {
    return explicitKey;
  }
  return resolvePayloadKey(item.name ?? item.dataKey);
}

export function resolveTooltipTitle(
  config: ChartConfig,
  item: ChartPayloadLike,
  label: unknown,
  labelKey?: string,
): React.ReactNode {
  if (
    (labelKey === undefined || labelKey.length === 0) &&
    typeof label === "string"
  ) {
    const labelConfig = config[label];
    return labelConfig ? labelConfig.label : label;
  }
  const key = resolveItemLookupKey(
    labelKey ?? readStringField(item, "dataKey"),
    item,
  );
  return getPayloadConfigFromPayload(config, item, key)?.label;
}

export function formatTooltipValue(value: unknown): string {
  return typeof value === "number"
    ? value.toLocaleString("en-US")
    : String(value);
}

export function resolveIndicatorColor(
  color: string | undefined,
  item: ChartPayloadLike,
  itemConfig: ChartConfig[string] | undefined,
): string | undefined {
  if (color !== undefined && color.length > 0) {
    return color;
  }
  const payloadFill = readStringField(item.payload, "fill");
  if (payloadFill !== undefined && payloadFill.length > 0) {
    return payloadFill;
  }
  if (item.color !== undefined && item.color.length > 0) {
    return item.color;
  }
  return itemConfig?.color;
}
