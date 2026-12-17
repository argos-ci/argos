import { formatDate, formatDuration } from "@argos/util/date-format";
import { invariant } from "@argos/util/invariant";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  DefaultZIndexes,
  Line,
  Rectangle,
  ReferenceLine,
  XAxis,
  YAxis,
  type BarShapeProps,
} from "recharts";

import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/ui/Charts";
import { formatCount } from "@/util/intl";

import {
  formatDay,
  getDayCount,
  getSavingMs,
  type ChartSuite,
  type TestSuite,
} from "./TestInsightsSuites";

type ShardedRun = TestSuite["shardedRuns"][number] & { suite: string };

/** What isn't a suite: an estimate, or a legend about all of them. */
const NEUTRAL_COLOR = "var(--gray-9)";

/** The time balancing saved, in every chart and whatever the suite. */
const SAVED_COLOR = "var(--background-color-success-active)";

/**
 * The recent runs drawn, whatever the number of suites. At most what the API
 * returns for each: past it, a suite's older runs would be missing among those
 * of the others.
 */
const RECENT_RUN_COUNT = 30;

/** The fewest days drawn, for a line to have somewhere to come from. */
export const MIN_DAY_COUNT = 2;

const MILLISECOND = 1;
const SECOND = 1000 * MILLISECOND;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** The steps a duration axis counts in: round in every unit. */
const DURATION_STEPS = [
  ...[1, 2, 5, 10, 20, 50, 100, 200, 500].map((count) => count * MILLISECOND),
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

const grid = <CartesianGrid vertical={false} />;

type LegendItem = {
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

/** Which way runs are compared, if balancing can change them at all. */
export type DurationComparison = "withoutBalancing" | "withBalancing" | null;

type DurationSeries = {
  label: string;
  color: string;
  isEstimate: boolean;
  /** One per day, null without a run to measure. */
  durations: (number | null)[];
};

/** The median run of each suite, then what that of a single one would be. */
function getDurationSeries(
  suites: ChartSuite[],
  comparison: DurationComparison,
): DurationSeries[] {
  const [suite, ...others] = suites;
  invariant(suite, "There is no suite to draw");
  const measured = suites.map(({ name, color, days }) => ({
    label: others.length > 0 ? name : "Median run",
    color,
    isEstimate: false,
    durations: days.map((day) => day.durationMs),
  }));
  if (!comparison) {
    return measured;
  }
  const estimate = { color: NEUTRAL_COLOR, isEstimate: true };
  return [
    ...measured,
    comparison === "withoutBalancing"
      ? {
          ...estimate,
          label: "Without balancing (estimate)",
          durations: suite.days.map((day) => day.durationWithoutBalancingMs),
        }
      : {
          ...estimate,
          label: "With balancing (estimate)",
          durations: suite.days.map((day) => day.durationWithBalancingMs),
        },
  ];
}

/** The days since the first run: a new project has few. */
function getDrawnDays(suites: ChartSuite[]) {
  const [suite] = suites;
  invariant(suite, "There is no suite to draw");
  const days = suite.days.map((day, index) => ({
    index,
    ts: new Date(day.date).getTime(),
    runCount: suites.reduce(
      (sum, { days }) => sum + (days[index]?.runCount ?? 0),
      0,
    ),
  }));
  return days.slice(-Math.max(getDayCount(suites), MIN_DAY_COUNT));
}

/** A few days to label, counted back from today. */
export function getDayTicks(days: { ts: number }[]) {
  const step = days.length > 14 ? 7 : days.length > 7 ? 2 : 1;
  return days
    .filter((_day, index) => (days.length - 1 - index) % step === 0)
    .map((day) => day.ts);
}

/**
 * The day balancing started, when runs from before it are drawn: the line drops
 * there.
 */
function getBalancingStart(suites: ChartSuite[], days: { ts: number }[]) {
  const [suite, ...others] = suites;
  if (
    !suite?.balancedSince ||
    !suite.runsBeforeBalancing ||
    others.length > 0
  ) {
    return null;
  }
  const start = Date.parse(suite.balancedSince);
  return days.findLast((day) => day.ts <= start)?.ts ?? null;
}

/** What to draw over a duration: the time balancing cost isn't shown there. */
function getSavedMs(input: Parameters<typeof getSavingMs>[0]) {
  return Math.max(0, getSavingMs(input));
}

/** The median run of each day: a line per suite, as they take different times. */
export function RunDurationChart(props: {
  suites: ChartSuite[];
  /** Null for several suites. */
  comparison: DurationComparison;
}) {
  const { suites, comparison } = props;
  const series = getDurationSeries(suites, comparison);
  const days = getDrawnDays(suites);
  const data = days.map((day) => {
    const durations = series.map(
      ({ durations }) => durations[day.index] ?? null,
    );
    const [durationMs, durationWithoutBalancingMs] = durations;
    const savedMs =
      comparison === "withoutBalancing" &&
      durationMs &&
      durationWithoutBalancingMs
        ? getSavedMs({ durationMs, durationWithoutBalancingMs })
        : 0;
    return {
      ...day,
      durations,
      savedMs,
      saved: durationMs ? [durationMs, durationMs + savedMs] : null,
    };
  });
  const showsSaving = data.some((day) => day.savedMs > 0);
  // The first day of a project: points, with no line to go through them.
  const isSingleDay =
    data.filter((day) => day.durations.some((duration) => duration !== null))
      .length === 1;
  const max = Math.max(
    ...data.flatMap((day) => day.durations.map((duration) => duration ?? 0)),
  );
  const balancingStart = getBalancingStart(suites, days);
  const legend: LegendItem[] =
    series.length > 1
      ? series.map(({ label, color, isEstimate }) => ({
          label,
          color,
          shape: isEstimate ? "dashed" : "line",
        }))
      : [];
  if (showsSaving) {
    legend.push({ label: "Time saved", color: SAVED_COLOR, shape: "bar" });
  }
  return (
    <ChartLayout legend={legend}>
      <ComposedChart data={data} margin={{ top: 20, right: 12, left: 0 }}>
        {grid}
        <YAxis {...getDurationAxisProps(max)} />
        <XAxis
          dataKey="ts"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          ticks={getDayTicks(days)}
          tickFormatter={(value: number) => formatDay(new Date(value))}
          tickLine={false}
          axisLine={false}
          tickMargin={12}
          // Room for the labels of the first and last days, and for the one of the
          // day balancing started, next to the durations.
          padding={{ left: 40, right: 24 }}
        />
        <ChartTooltip
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              valueFormatter={formatDuration}
              labelFormatter={(_value, payload) => {
                const day: (typeof data)[number] | undefined =
                  payload[0]?.payload;
                invariant(day, "A tooltip is shown for a day");
                return `${formatDay(new Date(day.ts))}, ${formatCount(day.runCount, "run")}`;
              }}
            />
          }
        />
        {showsSaving ? (
          <Area
            dataKey="saved"
            type="linear"
            fill={SAVED_COLOR}
            fillOpacity={0.7}
            stroke="none"
            activeDot={false}
            // The tooltip has both lines it runs between.
            tooltipType="none"
            connectNulls
            isAnimationActive={false}
          />
        ) : null}
        {balancingStart === null ? null : (
          <ReferenceLine
            x={balancingStart}
            stroke={NEUTRAL_COLOR}
            label={{
              value: "Balancing on",
              position: "top",
              fill: "var(--text-color-low)",
            }}
          />
        )}
        {series.map(({ label, color, isEstimate }, index) => (
          <Line
            key={label}
            name={label}
            dataKey={`durations.${index}`}
            type="linear"
            stroke={color}
            strokeWidth={2}
            strokeDasharray={isEstimate ? "4 4" : undefined}
            // Dots are drawn over every line, so those of an estimate would hide
            // a measure equal to it.
            dot={
              (isSingleDay || !isEstimate) && {
                r: isSingleDay ? 4 : 2,
                fill: color,
                stroke: "none",
              }
            }
            activeDot={!isEstimate}
            // Days without runs are skipped rather than drawn as a gap: a suite
            // that rests on weekends would be cut every week.
            connectNulls
            isAnimationActive={false}
            // The tooltip lists lines in this order, the estimate last, yet a
            // measure is drawn over an estimate equal to it.
            zIndex={DefaultZIndexes.line + (isEstimate ? 0 : 1)}
          />
        ))}
      </ComposedChart>
    </ChartLayout>
  );
}

/** What each run took, and the time balancing saved it on top. */
export function RecentRunsChart(props: { suites: ChartSuite[] }) {
  const { suites } = props;
  const data = suites
    .flatMap((suite) =>
      suite.shardedRuns.map((run) => ({
        ...run,
        suite: suite.name,
        savedMs: getSavedMs({ ...run, durationMs: run.slowestShardMs }),
        color: suite.color,
      })),
    )
    .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(-RECENT_RUN_COUNT);
  const days = new Map(
    data.map((run) => [run.id, formatDay(new Date(run.createdAt))]),
  );
  // A day's runs share a label, under the first of them.
  const ticks = data
    .filter((run, index) => {
      const previous = data[index - 1];
      return !previous || days.get(previous.id) !== days.get(run.id);
    })
    .map((run) => run.id);

  const legend: LegendItem[] = [];
  if (suites.length > 1) {
    for (const suite of suites) {
      if (data.some((run) => run.suite === suite.name)) {
        legend.push({ label: suite.name, color: suite.color, shape: "bar" });
      }
    }
  }
  const [suite, ...others] = suites;
  const color = suite && others.length === 0 ? suite.color : NEUTRAL_COLOR;
  if (new Set(data.map((run) => run.balanced)).size > 1) {
    legend.push(
      { label: "Balanced", color, shape: "bar" },
      { label: "Not balanced", color, shape: "hollow" },
    );
  }
  if (data.some((run) => run.savedMs > 0)) {
    if (legend.length === 0) {
      legend.push({ label: "Run duration", color, shape: "bar" });
    }
    legend.push({
      label: "Time saved (estimate)",
      color: SAVED_COLOR,
      shape: "bar",
    });
  }
  return (
    <ChartLayout legend={legend}>
      <BarChart data={data} margin={{ top: 20, right: 12, left: 0 }}>
        {grid}
        <YAxis
          {...getDurationAxisProps(
            Math.max(...data.map((run) => run.slowestShardMs + run.savedMs)),
          )}
        />
        <XAxis
          dataKey="id"
          ticks={ticks}
          tickFormatter={(id: string) => days.get(id) ?? ""}
          tickLine={false}
          axisLine={false}
          tickMargin={12}
          minTickGap={16}
        />
        <ChartTooltip
          isAnimationActive={false}
          cursor={{ stroke: "none" }}
          content={
            <ChartTooltipContent
              labelFormatter={(_value, payload) => {
                const run: ShardedRun | undefined = payload[0]?.payload;
                invariant(run, "A tooltip is shown for a run");
                return <RunLabel run={run} />;
              }}
              formatter={(_value, _name, item) => (
                <RunFigures run={item.payload} />
              )}
            />
          }
        />
        <Bar
          dataKey="slowestShardMs"
          stackId="run"
          radius={2}
          maxBarSize={12}
          shape={RunBar}
          isAnimationActive={false}
        />
        <Bar
          dataKey="savedMs"
          stackId="run"
          radius={2}
          maxBarSize={12}
          fill={SAVED_COLOR}
          // The tooltip of a run has every figure already.
          tooltipType="none"
          isAnimationActive={false}
        />
      </BarChart>
    </ChartLayout>
  );
}

/** Filled when balanced: the color already tells the suite. */
function RunBar(props: BarShapeProps) {
  const run: ShardedRun & { color: string } = props.payload;
  return (
    <Rectangle
      {...props}
      fill={run.color}
      fillOpacity={run.balanced ? 1 : 0.15}
      stroke={run.balanced ? "none" : run.color}
    />
  );
}

function RunLabel(props: { run: ShardedRun }) {
  const { run } = props;
  return (
    <div className="max-w-60">
      <div className="truncate">{run.branch}</div>
      <div className="text-low font-normal">
        {run.suite} on {run.commit.slice(0, 7)},{" "}
        {formatDate(new Date(run.createdAt), "monthDayTime", {
          locale: navigator.language,
        })}
      </div>
    </div>
  );
}

function RunFigures(props: { run: ShardedRun }) {
  const { run } = props;
  const savingMs = getSavingMs({ ...run, durationMs: run.slowestShardMs });
  const rows = [
    { label: "Slowest shard", value: formatDuration(run.slowestShardMs) },
    { label: "Fastest shard", value: formatDuration(run.fastestShardMs) },
    ...(run.balanced
      ? [
          {
            label: "Without balancing (estimate)",
            value: formatDuration(run.durationWithoutBalancingMs),
          },
          savingMs < 0
            ? { label: "Lost", value: formatDuration(-savingMs) }
            : { label: "Saved", value: formatDuration(savingMs) },
        ]
      : [{ label: "Balancing", value: "Off" }]),
  ];
  return (
    <dl className="grid flex-1 grid-cols-[1fr_auto] gap-x-4 gap-y-1">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-low">{row.label}</dt>
          <dd className="text-right font-medium tabular-nums">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
