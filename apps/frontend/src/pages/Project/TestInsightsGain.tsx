import { formatDuration } from "@argos/util/date-format";
import { clsx } from "clsx";

import { Card } from "@/ui/Card";
import { formatCount } from "@/util/intl";

import { AutomationLibraryIcon } from "../Build/metadata/automationLibrary/AutomationLibraryIcon";
import { formatDay, getSavingMs, type ChartSuite } from "./TestInsightsSuites";

/**
 * The fewest runs measured before balancing worth showing: a couple may have
 * run on slow machines.
 */
const MIN_RUNS_BEFORE = 5;

type BalancedRuns = NonNullable<ChartSuite["balancedRuns"]>;

/**
 * What balancing changes to the runs of the suites that balance their shards.
 * They are named when others are shown.
 */
export function BalancingGain(props: { suites: ChartSuite[] }) {
  const { suites } = props;
  const gains = suites.flatMap((suite) =>
    suite.balancedRuns ? [{ suite, runs: suite.balancedRuns }] : [],
  );
  // On one scale, for suites to compare too.
  const max = Math.max(
    ...gains.flatMap(({ runs }) => [
      runs.durationMs,
      runs.durationWithoutBalancingMs,
    ]),
  );
  return (
    <Card>
      {gains.map(({ suite, runs }) => (
        <section
          key={suite.name}
          aria-label={`Time balancing saves on ${suite.name}`}
          className="border-b-thin grid gap-x-12 gap-y-5 p-5 last:border-b-0 lg:grid-cols-[18rem_1fr]"
        >
          <Gain suite={suite} runs={runs} namesSuite={suites.length > 1} />
          <div className="flex flex-col gap-3">
            <DurationBars runs={runs} color={suite.color} max={max} />
            <p className="text-low text-xs">{getEvidence(suite, runs)}</p>
          </div>
        </section>
      ))}
    </Card>
  );
}

function Gain(props: {
  suite: ChartSuite;
  runs: BalancedRuns;
  namesSuite: boolean;
}) {
  const { suite, runs, namesSuite } = props;
  const savingMs = getSavingMs(runs);
  const share = Math.abs(
    savingMs / runs.durationWithoutBalancingMs,
  ).toLocaleString(undefined, { style: "percent" });
  const savesTime = savingMs > 0;
  return (
    <div className="flex flex-col justify-center">
      <h2 className="text-low flex items-center gap-1.5 text-sm font-medium">
        {namesSuite ? (
          <>
            {savesTime ? "Time saved on" : "Balancing"}
            <AutomationLibraryIcon name={suite.framework} className="size-4" />
            <span className="text-default truncate">{suite.name}</span>
          </>
        ) : (
          <>{savesTime ? "Time saved by balancing" : "Balancing"}</>
        )}
      </h2>
      {savingMs === 0 ? (
        <>
          <p className="mt-1.5 text-2xl font-black">Shards in balance</p>
          <p className="text-low mt-1 text-sm">
            They were nearly even already. Argos keeps them that way as your
            tests change.
          </p>
        </>
      ) : (
        <>
          <p className="mt-1.5 flex items-baseline gap-1.5">
            <span
              className={clsx(
                "text-4xl font-black tabular-nums",
                savesTime && "text-success-low",
              )}
            >
              {formatDuration(Math.abs(savingMs))}
            </span>
            <span className="font-medium">
              {savesTime ? "less per run" : "more per run"}
            </span>
          </p>
          <p className="text-low mt-1 text-sm">
            {`Your CI waits ${share} ${savesTime ? "less" : "more"} for this suite.`}
          </p>
        </>
      )}
    </div>
  );
}

/** A median run with balancing, over the same one without. */
function DurationBars(props: {
  runs: BalancedRuns;
  color: string;
  max: number;
}) {
  const { runs, color, max } = props;
  const savingMs = getSavingMs(runs);
  const getWidth = (durationMs: number) => `${(durationMs / max) * 100}%`;
  return (
    <dl className="flex flex-col gap-3">
      <DurationBar label="With balancing" durationMs={runs.durationMs}>
        <div
          className="h-full rounded-sm"
          style={{ width: getWidth(runs.durationMs), background: color }}
        />
        {savingMs > 0 ? (
          <div
            className="bg-success-active ml-0.5 h-full rounded-sm"
            style={{ width: `calc(${getWidth(savingMs)} - 2px)` }}
          />
        ) : null}
      </DurationBar>
      <DurationBar
        label={
          <>
            Without balancing <span className="text-low">(estimate)</span>
          </>
        }
        durationMs={runs.durationWithoutBalancingMs}
      >
        <div
          className="bg-active h-full rounded-sm"
          style={{ width: getWidth(runs.durationWithoutBalancingMs) }}
        />
      </DurationBar>
    </dl>
  );
}

function DurationBar(props: {
  label: React.ReactNode;
  durationMs: number;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex justify-between gap-4 text-sm">
        <dt>{props.label}</dt>
        <dd className="font-medium tabular-nums">
          {formatDuration(props.durationMs)}
        </dd>
      </div>
      <div aria-hidden className="flex h-3">
        {props.children}
      </div>
    </div>
  );
}

/** Which runs the figures come from, and the ones that check the estimate. */
function getEvidence(suite: ChartSuite, runs: BalancedRuns) {
  const { balancedSince, runsBeforeBalancing: runsBefore } = suite;
  const source = `Median of ${formatCount(runs.count, "balanced run")}.`;
  if (!balancedSince || !runsBefore || runsBefore.count < MIN_RUNS_BEFORE) {
    return source;
  }
  return `${source} Before balancing started on ${formatDay(new Date(balancedSince))}, the median of ${formatCount(runsBefore.count, "run")} was ${formatDuration(runsBefore.durationMs)}.`;
}
