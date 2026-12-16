import { formatDate, formatDuration } from "@argos/util/date-format";
import { invariant } from "@argos/util/invariant";
import {
  Bar,
  BarChart,
  CartesianGrid,
  DefaultZIndexes,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";

import type { ProjectTestInsights_ProjectQuery } from "@/gql/graphql";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  getTimeTicks,
} from "@/ui/Charts";
import { formatCount } from "@/util/intl";

export type TestSuite = NonNullable<
  ProjectTestInsights_ProjectQuery["project"]
>["testInsights"][number];

/** A suite to draw, in the color that stands for it in every chart. */
export type ChartSuite = TestSuite & { color: string };

type ShardedRun = TestSuite["shardedRuns"][number] & { suite: string };

/** What isn't a suite: an estimate, or a legend about all of them. */
const NEUTRAL_COLOR = "var(--gray-9)";

/**
 * The runs compared by the shard spread, whatever the number of suites. At most
 * what the API returns for each: past it, a suite's older runs would be missing
 * among those of the others.
 */
const SHARDED_RUN_COUNT = 30;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** The steps a duration axis counts in: round in seconds, minutes or hours. */
const DURATION_STEPS = [
  ...[1, 2, 5, 10, 15, 30].map((count) => count * SECOND),
  ...[1, 2, 5, 10, 15, 30].map((count) => count * MINUTE),
  ...[1, 2, 5, 10, 24].map((count) => count * HOUR),
];

const MAX_DURATION_STEPS = 5;

/** A duration axis from zero, so lengths compare. */
function getDurationAxisProps(max: number) {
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

function ChartLayout(props: {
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

/**
 * A suite's median run and what it would be otherwise, or the median run of
 * several suites: with an estimate each, the lines would cross out of reading.
 */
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
  if (others.length > 0 || !comparison) {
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

/** The median run of each day: a line per suite, as they take different times. */
export function RunDurationChart(props: {
  suites: ChartSuite[];
  /** Ignored for several suites. */
  comparison: DurationComparison;
}) {
  const { suites, comparison } = props;
  const series = getDurationSeries(suites, comparison);
  const [suite] = suites;
  invariant(suite, "There is no suite to draw");
  const data = suite.days.map((day, index) => ({
    ts: new Date(day.date).getTime(),
    runCount: suites.reduce(
      (sum, { days }) => sum + (days[index]?.runCount ?? 0),
      0,
    ),
    durations: series.map(({ durations }) => durations[index] ?? null),
  }));
  const first = data[0];
  const last = data.at(-1);
  invariant(first && last, "Test insights have no days");
  // The first day of a project: points, with no line to go through them.
  const isSingleDay =
    data.filter((day) => day.durations.some((duration) => duration !== null))
      .length === 1;
  const max = Math.max(
    ...data.flatMap((day) => day.durations.map((duration) => duration ?? 0)),
  );
  return (
    <ChartLayout
      legend={
        series.length > 1
          ? series.map(({ label, color, isEstimate }) => ({
              label,
              color,
              shape: isEstimate ? "dashed" : "line",
            }))
          : []
      }
    >
      <LineChart data={data} margin={{ top: 8, right: 12, left: 0 }}>
        {grid}
        <YAxis {...getDurationAxisProps(max)} />
        <XAxis
          dataKey="ts"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          ticks={getTimeTicks(new Date(first.ts), new Date(last.ts), "day", 7)}
          tickFormatter={(value: number) => formatDay(new Date(value))}
          tickLine={false}
          axisLine={false}
          tickMargin={12}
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
      </LineChart>
    </ChartLayout>
  );
}

/** Each run as a bar from its fastest shard to its slowest. */
export function ShardSpreadChart(props: { suites: ChartSuite[] }) {
  const { suites } = props;
  const data = suites
    .flatMap((suite) =>
      suite.shardedRuns.map((run) => ({
        ...run,
        suite: suite.name,
        spread: [run.fastestShardMs, run.slowestShardMs],
        // Filled when balanced: the color already tells the suite.
        fill: suite.color,
        fillOpacity: run.balanced ? 1 : 0.15,
        stroke: suite.color,
        strokeWidth: 1.5,
      })),
    )
    .toSorted((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(-SHARDED_RUN_COUNT);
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
  if (new Set(data.map((run) => run.balanced)).size > 1) {
    const [suite, ...others] = suites;
    const color = suite && others.length === 0 ? suite.color : NEUTRAL_COLOR;
    legend.push(
      { label: "Balanced", color, shape: "bar" },
      { label: "Not balanced", color, shape: "hollow" },
    );
  }
  return (
    <ChartLayout legend={legend}>
      <BarChart data={data} margin={{ top: 8, right: 12, left: 0 }}>
        {grid}
        <YAxis
          {...getDurationAxisProps(
            Math.max(...data.map((run) => run.slowestShardMs)),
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
                <RunShards run={item.payload} />
              )}
            />
          }
        />
        <Bar
          dataKey="spread"
          radius={3}
          maxBarSize={12}
          // Shards that finish together still leave a mark.
          minPointSize={3}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartLayout>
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

function RunShards(props: { run: ShardedRun }) {
  const { run } = props;
  const rows = [
    { label: "Slowest shard", value: formatDuration(run.slowestShardMs) },
    { label: "Fastest shard", value: formatDuration(run.fastestShardMs) },
    {
      label: "Difference",
      value: formatDuration(run.slowestShardMs - run.fastestShardMs),
    },
    { label: "Balancing", value: run.balanced ? "On" : "Off" },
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

function formatDay(date: Date) {
  return formatDate(date, "monthDay", { locale: navigator.language });
}
