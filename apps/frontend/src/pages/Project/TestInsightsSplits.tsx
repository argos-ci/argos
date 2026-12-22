import { formatDuration } from "@argos/util/date-format";
import { clsx } from "clsx";

import type { TestSuite } from "./TestInsightsSuites";

type ShardSplit = NonNullable<TestSuite["balancedRuns"]>["shards"][number];

/** How long the longest of the tracks takes to draw. */
const DRAW_MS = 900;

type ComparedRun = { durationMs: number; isEstimate: boolean };

/**
 * A median run as its test runner splits it, next to the same one split by
 * Argos: a track per shard, both on one time scale.
 *
 * The tracks are drawn at one speed, as the shards run: those of Argos finish
 * together, and the time saved fills up until the last of the others does.
 */
export function SplitComparison(props: {
  /** Empty when no run tells how its tests split: a track stands for all. */
  shards: ShardSplit[];
  balanced: ComparedRun;
  unbalanced: ComparedRun;
  /** The time balancing saves, 0 to show none. */
  savingMs: number;
  color: string;
}) {
  const { shards, balanced, unbalanced, savingMs, color } = props;
  const scaleMs = Math.max(balanced.durationMs, unbalanced.durationMs);
  const savedShare = savingMs / unbalanced.durationMs;
  return (
    <dl className="grid gap-x-14 gap-y-6 sm:grid-cols-2">
      <Split
        label="Without balancing"
        run={unbalanced}
        shares={shards.map((shard) => shard.unbalancedMs)}
        color="var(--gray-8)"
        scaleMs={scaleMs}
      />
      <Split
        label="With balancing"
        run={balanced}
        note={
          savingMs > 0
            ? `${savedShare.toLocaleString(undefined, { style: "percent" })} sooner`
            : null
        }
        shares={shards.map((shard) => shard.balancedMs)}
        color={color}
        scaleMs={scaleMs}
        savesRest={savingMs > 0}
      />
    </dl>
  );
}

function Split(props: {
  label: string;
  run: ComparedRun;
  /** What to retain of its duration. */
  note?: string | null;
  /** What the tests of each shard take, in any unit. */
  shares: number[];
  color: string;
  scaleMs: number;
  /** Whether the time left on the scale is time saved. */
  savesRest?: boolean;
}) {
  const { label, run, note, color, scaleMs, savesRest } = props;
  const shares = props.shares.length > 0 ? props.shares : [1];
  const longest = Math.max(1, ...shares);
  const runShare = run.durationMs / scaleMs;
  return (
    <div>
      <dt className="text-sm font-medium">
        {label}
        {run.isEstimate ? (
          <span className="text-low font-normal"> (estimate)</span>
        ) : null}
      </dt>
      <dd className="mt-1.5 flex items-baseline gap-2">
        <span className="text-2xl font-bold tracking-tight tabular-nums">
          {formatDuration(run.durationMs)}
        </span>
        {note ? (
          <span className="text-success-low text-sm font-medium">{note}</span>
        ) : null}
      </dd>
      <dd
        aria-hidden
        className={clsx(
          "mt-4 flex flex-col",
          shares.length > 8 ? "gap-1" : "gap-2",
        )}
      >
        {shares.map((share, index) => {
          // The run ends with its longest shard, whatever it does besides tests.
          const length = (share / longest) * runShare;
          return (
            <div
              key={index}
              className={clsx(
                "relative",
                shares.length > 8 ? "h-0.75" : "h-1.5",
              )}
            >
              {/* Until the run ends: what a shard that is done waits. */}
              <Segment start={0} length={runShare} className="bg-ui" />
              <Segment
                start={0}
                length={length}
                className="animate-draw-x motion-reduce:animate-none"
                color={color}
              />
              {savesRest ? (
                <Segment
                  start={runShare}
                  length={1 - runShare}
                  className="bg-success-active animate-draw-x ml-1 motion-reduce:animate-none"
                />
              ) : null}
            </div>
          );
        })}
      </dd>
    </div>
  );
}

/** A part of a track, placed in shares of the time scale. */
function Segment(props: {
  start: number;
  length: number;
  className: string;
  color?: string;
}) {
  const { start, length, className, color } = props;
  return (
    <div
      className={clsx("absolute inset-y-0 rounded-full", className)}
      style={{
        left: `${start * 100}%`,
        right: `${(1 - start - length) * 100}%`,
        background: color,
        animationDelay: `${start * DRAW_MS}ms`,
        animationDuration: `${length * DRAW_MS}ms`,
      }}
    />
  );
}
