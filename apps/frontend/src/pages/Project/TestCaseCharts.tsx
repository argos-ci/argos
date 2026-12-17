import { formatDuration } from "@argos/util/date-format";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";

import type { TestCaseDetails_TestCaseFragment } from "@/gql/graphql";
import { ChartTooltip, ChartTooltipContent } from "@/ui/Charts";

import { STATS_TIME_ZONE } from "./TestCases";
import {
  ChartLayout,
  getDayAxisProps,
  getDayLabel,
  getDaysSinceFirstRun,
  getDurationAxisProps,
  type LegendItem,
} from "./TestCharts";

type TestCaseDay = TestCaseDetails_TestCaseFragment["days"][number];

/** Both charts draw the same days, for one to explain the other. */
function getDrawnDays(days: TestCaseDay[]) {
  return getDaysSinceFirstRun(days).map((day) => ({
    ...day,
    ts: Date.parse(day.date),
  }));
}

export function TestDurationChart(props: { days: TestCaseDay[] }) {
  const days = getDrawnDays(props.days);
  const measuredCount = days.filter(
    (day) => day.meanDurationMs !== null,
  ).length;
  return (
    <ChartLayout legend={[]}>
      <LineChart data={days} margin={{ top: 20, right: 12, left: 0 }}>
        <CartesianGrid vertical={false} />
        <YAxis
          {...getDurationAxisProps(
            Math.max(...days.map((day) => day.meanDurationMs ?? 0)),
          )}
          // Holds "12m 30s" on a line.
          width={64}
        />
        <XAxis
          {...getDayAxisProps(days, STATS_TIME_ZONE)}
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          minTickGap={16}
          padding={{ left: 24, right: 24 }}
        />
        <ChartTooltip
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              valueFormatter={formatDuration}
              labelFormatter={(_value, payload) =>
                getDayLabel(payload, STATS_TIME_ZONE)
              }
            />
          }
        />
        <Line
          name="Mean duration"
          dataKey="meanDurationMs"
          type="linear"
          stroke="var(--violet-9)"
          strokeWidth={2}
          // The first day has no line to go through its point.
          dot={
            measuredCount === 1 && {
              r: 4,
              fill: "var(--violet-9)",
              stroke: "none",
            }
          }
          connectNulls
          isAnimationActive={false}
        />
      </LineChart>
    </ChartLayout>
  );
}

const RESULTS: (LegendItem & { dataKey: keyof TestCaseDay })[] = [
  {
    dataKey: "failedCount",
    label: "Failed",
    color: "var(--tomato-9)",
    shape: "bar",
  },
  {
    dataKey: "flakyCount",
    label: "Flaky",
    // Not the orange of a warning, which reads as the red of a failure.
    color: "var(--amber-9)",
    shape: "bar",
  },
];

/** Runs that passed are left out: they would flatten the others to nothing. */
export function TestResultsChart(props: { days: TestCaseDay[] }) {
  const days = getDrawnDays(props.days);
  return (
    <ChartLayout legend={RESULTS}>
      <BarChart data={days} margin={{ top: 20, right: 12, left: 0 }}>
        <CartesianGrid vertical={false} />
        <YAxis
          allowDecimals={false}
          tickLine={false}
          axisLine={false}
          width={40}
        />
        <XAxis {...getDayAxisProps(days, STATS_TIME_ZONE)} minTickGap={16} />
        <ChartTooltip
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              labelFormatter={(_value, payload) =>
                getDayLabel(payload, STATS_TIME_ZONE)
              }
            />
          }
        />
        {RESULTS.map(({ dataKey, label, color }) => (
          <Bar
            key={dataKey}
            name={label}
            dataKey={dataKey}
            fill={color}
            stackId="runs"
            maxBarSize={12}
            // Keeps two results of a day apart.
            stroke="var(--background-color-app)"
            strokeWidth={1}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ChartLayout>
  );
}
