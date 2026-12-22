import { formatDuration } from "@argos/util/date-format";
import { clsx } from "clsx";

import type { TestSuite } from "./TestInsightsSuites";

type ShardSplit = NonNullable<TestSuite["balancedRuns"]>["shards"][number];

/** How long the longest of the bars takes to draw. */
const DRAW_MS = 900;

/** The narrowest the time saved can be, in share of the scale, to be named. */
const MIN_LABELED_SHARE = 0.14;

type ComparedRun = { durationMs: number; isEstimate: boolean };

/**
 * A median run split by its test runner over the same one split by Argos: a bar
 * per shard, and the time between the two finishes.
 *
 * The bars are drawn at one speed, as the shards run: those of Argos finish
 * together, and the time saved fills up until the last of the others does.
 */
export function SplitComparison(props: {
  /** Empty when no run tells how its tests split: a bar then stands for all. */
  shards: ShardSplit[];
  balanced: ComparedRun;
  unbalanced: ComparedRun;
  /** The time balancing saves, 0 to show none. */
  savingMs: number;
  /** "saved" or "to save". */
  savingLabel: string;
  color: string;
  /** What the full width stands for, for suites to compare too. */
  scaleMs: number;
}) {
  const { shards, balanced, unbalanced, savingMs, color, scaleMs } = props;
  const start = (balanced.durationMs / scaleMs) * 100;
  const width = (savingMs / scaleMs) * 100;
  return (
    <dl className="flex flex-col gap-4">
      <Split
        label="Without balancing"
        run={unbalanced}
        shares={shards.map((shard) => shard.unbalancedMs)}
        color="var(--gray-7)"
        scaleMs={scaleMs}
      />
      <Split
        label="With balancing"
        run={balanced}
        shares={shards.map((shard) => shard.balancedMs)}
        color={color}
        scaleMs={scaleMs}
      >
        {savingMs > 0 ? (
          <div
            className="border-success bg-success-ui text-success-low animate-draw-x border-thin absolute inset-y-0 flex items-center justify-center rounded-sm border-dashed text-xs font-semibold whitespace-nowrap motion-reduce:animate-none"
            style={{
              // Off the bars it starts from.
              left: `calc(${start}% + 3px)`,
              width: `calc(${width}% - 3px)`,
              animationDelay: `${(start / 100) * DRAW_MS}ms`,
              animationDuration: `${(width / 100) * DRAW_MS}ms`,
            }}
          >
            {width / 100 >= MIN_LABELED_SHARE ? (
              <span className="max-sm:hidden">
                {formatDuration(savingMs)} {props.savingLabel}
              </span>
            ) : null}
          </div>
        ) : null}
      </Split>
    </dl>
  );
}

function Split(props: {
  label: string;
  run: ComparedRun;
  /** What the tests of each shard take, in any unit. */
  shares: number[];
  color: string;
  scaleMs: number;
  children?: React.ReactNode;
}) {
  const { label, run, color, scaleMs } = props;
  const shares = props.shares.length > 0 ? props.shares : [1];
  const longest = Math.max(1, ...shares);
  return (
    <div>
      {/* As wide as the longest bar: the duration reads at the finish. */}
      <div
        className="mb-1.5 flex min-w-fit justify-between gap-4 text-sm"
        style={{ width: `${(run.durationMs / scaleMs) * 100}%` }}
      >
        <dt className="whitespace-nowrap">
          {label}
          {run.isEstimate ? (
            <span className="text-low"> (estimate)</span>
          ) : null}
        </dt>
        <dd className="font-semibold tabular-nums">
          {formatDuration(run.durationMs)}
        </dd>
      </div>
      <div
        aria-hidden
        className={clsx(
          "relative flex flex-col",
          shares.length > 8 ? "gap-0.5" : "gap-1",
        )}
      >
        {shares.map((share, index) => {
          // The run ends with its longest shard, whatever it does besides tests.
          const length = (share / longest) * (run.durationMs / scaleMs);
          return (
            <div
              key={index}
              className={clsx(
                "animate-draw-x motion-reduce:animate-none",
                getBarClassName(shares.length),
              )}
              style={{
                width: `${length * 100}%`,
                background: color,
                animationDuration: `${length * DRAW_MS}ms`,
              }}
            />
          );
        })}
        {props.children}
      </div>
    </div>
  );
}

/** Thinner as they are more, for the two splits to stay in one glance. */
function getBarClassName(count: number) {
  if (count <= 2) {
    return "h-4 rounded-sm";
  }
  if (count <= 4) {
    return "h-3 rounded-sm";
  }
  return count <= 8 ? "h-2 rounded-xs" : "h-1 rounded-xs";
}
