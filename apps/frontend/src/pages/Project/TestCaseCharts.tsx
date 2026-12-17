import { invariant } from "@argos/util/invariant";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";

import { ChartTooltip, ChartTooltipContent } from "@/ui/Charts";
import { formatCount } from "@/util/intl";

import { formatStatsDay, formatTestDuration } from "./TestCases";
import {
  ChartLayout,
  getDayTicks,
  getDurationAxisProps,
  MIN_DAY_COUNT,
} from "./TestInsightsCharts";

type TestCaseDay = {
  date: string;
  passedCount: number;
  failedCount: number;
  flakyCount: number;
  skippedCount: number;
  meanDurationMs: number | null;
};

const FAILED = { label: "Failed", color: "var(--tomato-9)" };
// Not the orange of a warning, which reads as the red of a failure.
const FLAKY = { label: "Flaky", color: "var(--amber-9)" };

/** Both charts draw the days since the first run, for one to explain the other. */
function getDrawnDays(days: TestCaseDay[]) {
  const firstRun = days.findIndex(
    (day) => day.passedCount + day.failedCount + day.flakyCount > 0,
  );
  return days
    .slice(Math.min(Math.max(firstRun, 0), days.length - MIN_DAY_COUNT))
    .map((day) => ({ ...day, ts: Date.parse(day.date) }));
}

type DrawnDay = ReturnType<typeof getDrawnDays>[number];

function formatTick(ts: number) {
  return formatStatsDay(new Date(ts).toISOString());
}

function getDayLabel(payload: readonly { payload?: DrawnDay }[]) {
  const day = payload[0]?.payload;
  invariant(day, "A tooltip is shown for a day");
  const runCount = day.passedCount + day.failedCount + day.flakyCount;
  return `${formatStatsDay(day.date)}, ${formatCount(runCount, "run")}`;
}

const dayAxisProps = {
  dataKey: "ts",
  tickFormatter: formatTick,
  tickLine: false,
  axisLine: false,
  tickMargin: 12,
};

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
          // Zero reads the same in every unit.
          tickFormatter={(ms: number) => (ms ? formatTestDuration(ms) : "0")}
          // Holds "12m 30s" on a line.
          width={64}
        />
        <XAxis
          {...dayAxisProps}
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          ticks={getDayTicks(days)}
          minTickGap={16}
          padding={{ left: 24, right: 24 }}
        />
        <ChartTooltip
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              valueFormatter={formatTestDuration}
              labelFormatter={(_value, payload) => getDayLabel(payload)}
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

/** Runs that passed are left out: they would flatten the others to nothing. */
export function TestResultsChart(props: { days: TestCaseDay[] }) {
  const days = getDrawnDays(props.days);
  const bar = {
    stackId: "runs",
    maxBarSize: 12,
    isAnimationActive: false,
    // Keeps two results of a day apart.
    stroke: "var(--background-color-app)",
    strokeWidth: 1,
  };
  return (
    <ChartLayout
      legend={[FAILED, FLAKY].map((item) => ({ ...item, shape: "bar" }))}
    >
      <BarChart data={days} margin={{ top: 20, right: 12, left: 0 }}>
        <CartesianGrid vertical={false} />
        <YAxis
          allowDecimals={false}
          tickLine={false}
          axisLine={false}
          width={40}
        />
        <XAxis {...dayAxisProps} ticks={getDayTicks(days)} minTickGap={16} />
        <ChartTooltip
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              labelFormatter={(_value, payload) => getDayLabel(payload)}
            />
          }
        />
        <Bar
          {...bar}
          name={FAILED.label}
          dataKey="failedCount"
          fill={FAILED.color}
        />
        <Bar
          {...bar}
          name={FLAKY.label}
          dataKey="flakyCount"
          fill={FLAKY.color}
        />
      </BarChart>
    </ChartLayout>
  );
}
