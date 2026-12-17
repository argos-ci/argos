"use client";

import * as React from "react";
import { addUnit, startOfUnit, type TimeUnit } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import NumberFlow from "@number-flow/react";
import clsx from "clsx";
import * as RechartsPrimitive from "recharts";

// Format: { THEME_NAME: CSS_SELECTOR }
const THEMES = { light: "", dark: ".dark" } as const;
const NUMBER_OF_COLORS = 15;

export function getChartColorFromIndex(index: number) {
  return `hsl(var(--chart-${(index % NUMBER_OF_COLORS) + 1}))`;
}

export type ChartConfig = {
  [k in string]: {
    label?: React.ReactNode;
    count?: number;
    icon?: React.ComponentType;
  } & (
    | { color?: string; theme?: never }
    | { color?: never; theme: Record<keyof typeof THEMES, string> }
  );
};

type ChartContextProps = {
  config: ChartConfig;
};

const ChartContext = React.createContext<ChartContextProps | null>(null);

function useChart() {
  const context = React.useContext(ChartContext);

  if (!context) {
    throw new Error("useChart must be used within a <ChartContainer />");
  }

  return context;
}

export function ChartContainer({
  ref,
  id,
  className,
  children,
  config,
  ...props
}: React.ComponentPropsWithRef<"div"> & {
  config: ChartConfig;
  children: React.ComponentProps<
    typeof RechartsPrimitive.ResponsiveContainer
  >["children"];
}) {
  const uniqueId = React.useId();
  const chartId = `chart-${id || uniqueId.replace(/:/g, "")}`;

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-chart={chartId}
        ref={ref}
        className={clsx(
          "[&_.recharts-cartesian-axis-tick_text]:fill-text-low [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-low [&_.recharts-curve.recharts-tooltip-cursor]:stroke-low [&_.recharts-polar-grid_[stroke='#ccc']]:stroke-low [&_.recharts-radial-bar-background-sector]:fill-subtle [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-subtle [&_.recharts-reference-line_[stroke='#ccc']]:stroke-low flex justify-center text-xs [&_.recharts-dot[stroke='#fff']]:stroke-transparent [&_.recharts-layer]:outline-hidden [&_.recharts-sector]:outline-hidden [&_.recharts-sector[stroke='#fff']]:stroke-transparent [&_.recharts-surface]:outline-hidden",
          className,
        )}
        {...props}
      >
        <ChartStyle id={chartId} config={config} />
        <RechartsPrimitive.ResponsiveContainer>
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

const ChartStyle = ({ id, config }: { id: string; config: ChartConfig }) => {
  const colorConfig = Object.entries(config).filter(
    ([, config]) => config.theme || config.color,
  );

  if (!colorConfig.length) {
    return null;
  }

  return (
    <style
      dangerouslySetInnerHTML={{
        __html: Object.entries(THEMES)
          .map(
            ([theme, prefix]) => `
${prefix} [data-chart=${id}] {
${colorConfig
  .map(([key, itemConfig]) => {
    const color =
      itemConfig.theme?.[theme as keyof typeof itemConfig.theme] ||
      itemConfig.color;
    return color ? `  --color-${key}: ${color};` : null;
  })
  .join("\n")}
}
`,
          )
          .join("\n"),
      }}
    />
  );
};

export const ChartTooltip = RechartsPrimitive.Tooltip;

export function ChartTooltipContent({
  ref,
  active,
  payload: series,
  className,
  indicator = "dot",
  hideLabel = false,
  hideIndicator = false,
  showTotal = false,
  label,
  labelFormatter,
  labelClassName,
  formatter,
  valueFormatter,
  color,
  nameKey,
  labelKey,
}: React.ComponentProps<typeof RechartsPrimitive.Tooltip> &
  React.ComponentPropsWithRef<"div"> & {
    hideLabel?: boolean;
    hideIndicator?: boolean;
    /** For series that add up, such as stacked ones. */
    showTotal?: boolean;
    indicator?: "line" | "dot" | "dashed";
    label?: React.ReactNode;
    payload?: any[] | undefined;
    nameKey?: string;
    labelKey?: string;
    /**
     * Formats each row's value (and the Total), keeping the indicator and
     * series label — where `formatter` replaces the whole row.
     */
    valueFormatter?: (value: number) => React.ReactNode;
  }) {
  const { config } = useChart();

  // Recharts leaves `tooltipType="none"` to the content it is given.
  const payload = React.useMemo(
    () => series?.filter((item) => item.type !== "none"),
    [series],
  );

  const tooltipLabel = React.useMemo(() => {
    if (hideLabel || !payload?.length) {
      return null;
    }

    const [item] = payload;
    invariant(item, "payload is empty");
    const key = `${labelKey || item.dataKey || item.name || "value"}`;
    const itemConfig = getPayloadConfigFromPayload(config, item, key);
    const value =
      !labelKey && typeof label === "string"
        ? config[label as keyof typeof config]?.label || label
        : itemConfig?.label;

    if (labelFormatter) {
      return (
        <div className={clsx("font-medium", labelClassName)}>
          {labelFormatter(value, payload)}
        </div>
      );
    }

    if (!value) {
      return null;
    }

    return <div className={clsx("font-medium", labelClassName)}>{value}</div>;
  }, [
    label,
    labelFormatter,
    payload,
    hideLabel,
    labelClassName,
    config,
    labelKey,
  ]);

  if (!active || !payload?.length) {
    return null;
  }

  const nestLabel = payload.length === 1 && indicator !== "dot";

  const sum = payload
    .map((item) => (typeof item.value === "number" ? item.value : 0))
    .reduce((a, b) => a + b, 0);

  return (
    <div
      ref={ref}
      className={clsx(
        "border-default bg-app grid min-w-32 items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs shadow-xl",
        className,
      )}
    >
      {!nestLabel ? tooltipLabel : null}
      <div className="grid gap-1.5">
        {payload.map((item, index) => {
          const key = `${nameKey || item.name || item.dataKey || "value"}`;
          const itemConfig = getPayloadConfigFromPayload(config, item, key);
          const indicatorColor = color || item.payload.fill || item.color;

          return (
            <div
              key={item.dataKey}
              className={clsx(
                "[&>svg]:text-low flex w-full flex-wrap items-stretch gap-2 [&>svg]:size-2.5",
                indicator === "dot" && "items-center",
              )}
            >
              {formatter && item?.value !== undefined && item.name ? (
                formatter(item.value, item.name, item, index, item.payload)
              ) : (
                <>
                  {itemConfig?.icon ? (
                    <itemConfig.icon />
                  ) : (
                    !hideIndicator && (
                      <div
                        className={clsx(
                          "shrink-0 rounded-[2px] border-(--color-border) bg-(--color-bg)",
                          {
                            "h-2.5 w-2.5": indicator === "dot",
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
                    )
                  )}
                  <div
                    className={clsx(
                      "flex flex-1 justify-between gap-4 leading-none",
                      nestLabel ? "items-end" : "items-center",
                    )}
                  >
                    <div className="grid gap-1.5">
                      {nestLabel ? tooltipLabel : null}
                      <span className="text-low">
                        {itemConfig?.label || item.name}
                      </span>
                    </div>
                    {/* Present-or-not rather than truthy: a series worth zero
                        still has to print its figure. */}
                    {item.value != null && (
                      <span className="text-default font-medium tabular-nums">
                        {valueFormatter && typeof item.value === "number"
                          ? valueFormatter(item.value)
                          : item.value.toLocaleString()}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
        {payload.length > 1 && showTotal && (
          <div className="mt-1 flex w-full justify-between border-t pt-1 font-bold">
            <span>Total</span>
            <span>
              {valueFormatter ? valueFormatter(sum) : sum.toLocaleString()}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

// Helper to extract item config from a payload.
function getPayloadConfigFromPayload(
  config: ChartConfig,
  payload: unknown,
  key: string,
) {
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }

  const payloadPayload =
    "payload" in payload &&
    typeof payload.payload === "object" &&
    payload.payload !== null
      ? payload.payload
      : undefined;

  let configLabelKey: string = key;

  if (
    key in payload &&
    typeof payload[key as keyof typeof payload] === "string"
  ) {
    configLabelKey = payload[key as keyof typeof payload] as string;
  } else if (
    payloadPayload &&
    key in payloadPayload &&
    typeof payloadPayload[key as keyof typeof payloadPayload] === "string"
  ) {
    configLabelKey = payloadPayload[
      key as keyof typeof payloadPayload
    ] as string;
  }

  return configLabelKey in config
    ? config[configLabelKey]
    : config[key as keyof typeof config];
}

export const ChartLegend = RechartsPrimitive.Legend;

export function ChartLegendContent({
  ref,
  className,
  hideIcon = false,
  payload,
  verticalAlign = "bottom",
  nameKey,
}: React.ComponentPropsWithRef<"div"> &
  Pick<RechartsPrimitive.LegendProps, "verticalAlign"> & {
    payload?: readonly RechartsPrimitive.LegendPayload[] | undefined;
    hideIcon?: boolean;
    nameKey?: string;
  }) {
  const { config } = useChart();

  if (!payload?.length) {
    return null;
  }

  return (
    <div
      ref={ref}
      className={clsx(
        "scroll-mask-y-from-85% flex max-h-40 flex-wrap items-center justify-center gap-x-6 gap-y-2 overflow-auto",
        verticalAlign === "top" ? "pb-3" : "pt-3",
        className,
      )}
    >
      {payload.map((item) => {
        const key = `${nameKey || item.dataKey || "value"}`;
        const itemConfig = getPayloadConfigFromPayload(config, item, key);

        return (
          <div key={item.value}>
            <div
              className={clsx(
                "[&>svg]:text-low flex items-center gap-1.5 [&>svg]:size-3",
              )}
            >
              {itemConfig?.icon && !hideIcon ? (
                <itemConfig.icon />
              ) : (
                <div
                  className="size-2 shrink-0 rounded-[2px]"
                  style={{
                    backgroundColor: item.color,
                  }}
                />
              )}
              {itemConfig?.label}
            </div>
            {typeof itemConfig?.count === "number" && (
              <div className="mt-1 text-base font-bold">
                <NumberFlow value={itemConfig?.count} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Get ticks for a given date range and unit.
 */
export function getTimeTicks(from: Date, to: Date, unit: TimeUnit, step = 1) {
  const ticks = [];
  let current = startOfUnit(addUnit(from, 1, unit), unit);
  while (current < to) {
    ticks.push(current.getTime());
    current = addUnit(current, step, unit);
  }
  return ticks;
}
