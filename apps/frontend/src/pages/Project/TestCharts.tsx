import { formatDuration } from "@argos/util/date-format";
import { invariant } from "@argos/util/invariant";

import { ChartContainer } from "@/ui/Charts";
import { formatCount } from "@/util/intl";

import { formatDay } from "./TestInsightsSuites";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** The steps a duration axis counts in: round in every unit. */
const DURATION_STEPS = [
  1,
  2,
  5,
  10,
  20,
  50,
  100,
  200,
  500,
  ...[1, 2, 5, 10, 15, 30].map((count) => count * SECOND),
  ...[1, 2, 5, 10, 15, 30].map((count) => count * MINUTE),
  ...[1, 2, 5, 10, 24].map((count) => count * HOUR),
];

const MAX_DURATION_STEPS = 5;

/** A duration axis from zero, so lengths compare. */
export function getDurationAxisProps(max: number) {
  const step =
    DURATION_STEPS.find((step) => max / step <= MAX_DURATION_STEPS) ??
    Math.ceil(max / MAX_DURATION_STEPS / HOUR) * HOUR;
  const stepCount = Math.max(1, Math.ceil(max / step));
  return {
    domain: [0, stepCount * step],
    ticks: Array.from({ length: stepCount + 1 }, (_, index) => index * step),
    tickFormatter: formatDuration,
    tickLine: false,
    axisLine: false,
    width: 56,
  };
}

/** The fewest days drawn, for a line to have somewhere to come from. */
const MIN_DAY_COUNT = 2;

/** A new project, or a new test, has few. */
export function getDaysSinceFirstRun<Day extends { runCount: number }>(
  days: Day[],
): Day[] {
  const firstRun = days.findIndex((day) => day.runCount > 0);
  return days.slice(Math.min(firstRun, days.length - MIN_DAY_COUNT));
}

/** An axis of days, the time zone being the one they were cut in. */
export function getDayAxisProps(days: { ts: number }[], timeZone?: string) {
  // A few days to label, counted back from today.
  const step = days.length > 14 ? 7 : days.length > 7 ? 2 : 1;
  return {
    dataKey: "ts",
    ticks: days
      .filter((_day, index) => (days.length - 1 - index) % step === 0)
      .map((day) => day.ts),
    tickFormatter: (ts: number) => formatDay(new Date(ts), timeZone),
    tickLine: false,
    axisLine: false,
    tickMargin: 12,
  };
}

/** The title of a day's tooltip: "Sep 4, 12 runs". */
export function getDayLabel(
  payload: readonly { payload?: { ts: number; runCount: number } }[],
  timeZone?: string,
) {
  const day = payload[0]?.payload;
  invariant(day, "A tooltip is shown for a day");
  return `${formatDay(new Date(day.ts), timeZone)}, ${formatCount(day.runCount, "run")}`;
}

export type LegendItem = {
  label: string;
  color: string;
  /** Drawn like its mark in the chart. */
  shape: "line" | "dashed" | "bar" | "hollow";
};

const legendShapeClassNames: Record<LegendItem["shape"], string> = {
  line: "w-3.5 border-t-2",
  dashed: "w-3.5 border-t-2 border-dashed",
  bar: "size-2 rounded-xs border-4",
  hollow: "size-2 rounded-xs border-[1.5px]",
};

export function ChartLayout(props: {
  /** Empty for a single series, which the card's title names. */
  legend: LegendItem[];
  children: React.ComponentProps<typeof ChartContainer>["children"];
}) {
  return (
    <div className="flex size-full flex-1 flex-col gap-3 self-stretch">
      <ChartContainer config={{}} className="min-h-54 w-full flex-1">
        {props.children}
      </ChartContainer>
      {props.legend.length > 0 ? (
        <ul className="text-low flex flex-wrap justify-center gap-x-6 gap-y-2 text-xs">
          {props.legend.map((item) => (
            <li key={item.label} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={legendShapeClassNames[item.shape]}
                style={{ borderColor: item.color }}
              />
              {item.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
