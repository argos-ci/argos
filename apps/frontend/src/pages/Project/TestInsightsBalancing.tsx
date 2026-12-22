import { formatDuration } from "@argos/util/date-format";
import { invariant } from "@argos/util/invariant";
import { clsx } from "clsx";
import { ScaleIcon } from "lucide-react";

import { Card } from "@/ui/Card";
import { Code } from "@/ui/Code";
import { Pre } from "@/ui/Pre";
import { formatCount, formatList } from "@/util/intl";

import { AutomationLibraryIcon } from "../Build/metadata/automationLibrary/AutomationLibraryIcon";
import { SplitComparison } from "./TestInsightsSplits";
import {
  formatDay,
  getSavingMs,
  getSuiteSavingMs,
  type BalancedSuite,
  type ChartSuite,
  type TestSuite,
} from "./TestInsightsSuites";

/**
 * The fewest runs measured before balancing worth showing: a couple may have
 * run on slow machines.
 */
const MIN_RUNS_BEFORE = 5;

/** The runners Argos balances, and how to turn balancing on. */
const RUNNERS = [
  {
    framework: "playwright",
    name: "Playwright",
    shardsBy: "tests",
    requirement: "Playwright 1.65 or later",
    fileName: "playwright.config.ts",
    code: `reporter: [
  [
    "@argos-ci/playwright/reporter",
    createArgosReporterOptions({
      uploadToArgos: !!process.env.CI,
      balancing: true,
    }),
  ],
],`,
  },
  {
    framework: "vitest",
    name: "Vitest",
    shardsBy: "files",
    requirement: "Vitest 4 or later",
    fileName: "vitest.config.ts",
    code: `plugins: [
  argosVitestPlugin({
    uploadToArgos: !!process.env.CI,
    balancing: true,
  }),
],`,
  },
];

function findRunner(framework: string) {
  return RUNNERS.find((runner) => runner.framework === framework);
}

/** A suite with runs of several shards that didn't balance them. */
type UnbalancedSuite = TestSuite & {
  unbalancedRuns: NonNullable<TestSuite["unbalancedRuns"]>;
};

/** The fewest runs that tell what balancing would save: one or two may lie. */
const MIN_UNBALANCED_RUNS = 10;

/** Whether a suite that doesn't balance would be faster if it did. */
export function checkWouldGain<T extends TestSuite>(
  suite: T,
): suite is T & UnbalancedSuite {
  const { framework, balanced, unbalancedRuns: runs } = suite;
  return (
    !balanced &&
    findRunner(framework) !== undefined &&
    runs !== null &&
    runs.count >= MIN_UNBALANCED_RUNS &&
    getSavingMs({
      durationMs: runs.durationWithBalancingMs,
      durationWithoutBalancingMs: runs.durationMs,
    }) > 0
  );
}

function formatShare(share: number) {
  return Math.abs(share).toLocaleString(undefined, { style: "percent" });
}

/** What balancing changes to the runs of the suites that balance. */
export function BalancingGain(props: {
  suites: (ChartSuite & BalancedSuite)[];
  /** Whether other suites are shown, to tell which ones this is about. */
  namesSuites: boolean;
}) {
  const { suites, namesSuites } = props;
  const scaleMs = Math.max(
    ...suites.flatMap(({ balancedRuns }) => [
      balancedRuns.durationMs,
      balancedRuns.durationWithoutBalancingMs,
    ]),
  );
  return (
    <Card>
      {suites.map((suite) => {
        const runs = suite.balancedRuns;
        return (
          <Comparison
            key={suite.name}
            aria-label={`Time balancing saves on ${suite.name}`}
            headline={<GainHeadline suite={suite} namesSuite={namesSuites} />}
            showsShards={runs.shards.length > 0}
            evidence={getEvidence(suite)}
          >
            <SplitComparison
              shards={runs.shards}
              balanced={{ durationMs: runs.durationMs, isEstimate: false }}
              unbalanced={{
                durationMs: runs.durationWithoutBalancingMs,
                isEstimate: true,
              }}
              savingMs={Math.max(0, getSuiteSavingMs(suite))}
              savingLabel="saved"
              color={suite.color}
              scaleMs={scaleMs}
            />
          </Comparison>
        );
      })}
    </Card>
  );
}

/** What a suite would gain from balancing, then how to turn it on. */
export function BalancingPotential(props: {
  suites: (ChartSuite & UnbalancedSuite)[];
  namesSuites: boolean;
}) {
  const { suites, namesSuites } = props;
  const runners = RUNNERS.filter(({ framework }) =>
    suites.some((suite) => suite.framework === framework),
  );
  const scaleMs = Math.max(
    ...suites.map(({ unbalancedRuns }) => unbalancedRuns.durationMs),
  );
  return (
    <Card intent="primary">
      {suites.map((suite) => {
        const runs = suite.unbalancedRuns;
        const runner = findRunner(suite.framework);
        invariant(runner, "No way to balance a suite said to gain from it");
        const savingMs = runs.durationMs - runs.durationWithBalancingMs;
        return (
          <Comparison
            key={suite.name}
            aria-label={`Time balancing would save on ${suite.name}`}
            headline={
              <Headline
                eyebrow={
                  <Eyebrow suite={suite} namesSuite={namesSuites}>
                    Balancing is off
                  </Eyebrow>
                }
                figure={formatDuration(savingMs)}
                unit="to save per run"
                figureClassName="text-primary-low"
              >
                {runner.name} gives each shard the same number of{" "}
                {runner.shardsBy}, however long they take. Argos would give them
                the same amount of work, and this suite would finish{" "}
                {formatShare(savingMs / runs.durationMs)} sooner.
              </Headline>
            }
            showsShards={runs.shards.length > 0}
            evidence={`Median of ${formatCount(runs.count, "run")} over the last 30 days, ${formatDuration(suite.potentialSavingMs)} to save in all.`}
          >
            <SplitComparison
              shards={runs.shards}
              balanced={{
                durationMs: runs.durationWithBalancingMs,
                isEstimate: true,
              }}
              unbalanced={{ durationMs: runs.durationMs, isEstimate: false }}
              savingMs={savingMs}
              savingLabel="to save"
              color={suite.color}
              scaleMs={scaleMs}
            />
          </Comparison>
        );
      })}
      <div className="bg-subtle grid gap-x-12 gap-y-4 p-6 lg:grid-cols-[20rem_1fr]">
        <div>
          <h3 className="font-semibold">Balance your shards</h3>
          <p className="text-low mt-1 text-sm text-pretty">
            Add <Code>balancing: true</Code> to the Argos reporter and keep
            running your shards with{" "}
            <Code className="whitespace-nowrap">--shard</Code>. Requires{" "}
            {formatList(runners.map((runner) => runner.requirement))}.
          </p>
        </div>
        <div className="flex flex-col gap-4">
          {runners.map((runner) => (
            <div key={runner.framework}>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
                <AutomationLibraryIcon
                  name={runner.framework}
                  className="size-3.5"
                />
                {runner.fileName}
              </div>
              <Pre code={runner.code} className="text-xs" />
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

/** What to retain about a suite, next to the runs it comes from. */
function Comparison(props: {
  "aria-label": string;
  headline: React.ReactNode;
  /** Whether the bars are shards, or whole runs. */
  showsShards: boolean;
  evidence: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={props["aria-label"]}
      className="border-b-thin grid items-center gap-x-12 gap-y-6 p-6 last:border-b-0 lg:grid-cols-[20rem_1fr]"
    >
      {props.headline}
      <div className="flex min-w-0 flex-col gap-3">
        {props.children}
        <p className="text-low text-xs">
          {props.showsShards
            ? "Each bar is a shard, and the run ends with the longest. "
            : null}
          {props.evidence}
        </p>
      </div>
    </section>
  );
}

function Headline(props: {
  eyebrow: React.ReactNode;
  figure: string;
  unit?: string;
  figureClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      {props.eyebrow}
      <h2 className="mt-3">
        <span
          className={clsx(
            "block leading-none font-black tracking-tight tabular-nums",
            props.unit ? "text-5xl" : "text-3xl",
            props.figureClassName,
          )}
        >
          {props.figure}
        </span>{" "}
        {props.unit ? (
          <span className="mt-1.5 block text-lg font-semibold">
            {props.unit}
          </span>
        ) : null}
      </h2>
      <p className="text-low mt-2 text-sm text-pretty">{props.children}</p>
    </div>
  );
}

function Eyebrow(props: {
  suite: ChartSuite;
  namesSuite: boolean;
  children: React.ReactNode;
}) {
  const { suite, namesSuite } = props;
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
      {namesSuite ? (
        <>
          <AutomationLibraryIcon
            name={suite.framework}
            className="size-4 shrink-0"
          />
          <span className="truncate">{suite.name}</span>
          <span className="text-low whitespace-nowrap">· {props.children}</span>
        </>
      ) : (
        <>
          <ScaleIcon className="text-low size-4 shrink-0" />
          <span className="text-low">{props.children}</span>
        </>
      )}
    </div>
  );
}

function GainHeadline(props: {
  suite: ChartSuite & BalancedSuite;
  namesSuite: boolean;
}) {
  const { suite, namesSuite } = props;
  // A suite that moved to a runner Argos doesn't balance keeps its past runs.
  const runner = findRunner(suite.framework)?.name ?? "Your test runner";
  const savingMs = getSuiteSavingMs(suite);
  const eyebrow = (
    <Eyebrow suite={suite} namesSuite={namesSuite}>
      Balancing is on
    </Eyebrow>
  );
  if (savingMs === 0) {
    return (
      <Headline eyebrow={eyebrow} figure="Shards in balance">
        {runner} splits this suite almost evenly on its own today. Argos keeps
        it that way as your tests change.
      </Headline>
    );
  }
  const figure = formatDuration(Math.abs(savingMs));
  if (savingMs < 0) {
    return (
      <Headline eyebrow={eyebrow} figure={`${figure} longer per run`}>
        {runner} happens to split this suite well today. Argos plans every run
        again from your latest durations, so its split follows your tests.
      </Headline>
    );
  }
  const share = savingMs / suite.balancedRuns.durationWithoutBalancingMs;
  return (
    <Headline
      eyebrow={eyebrow}
      figure={figure}
      unit="faster per run"
      figureClassName="text-success-low"
    >
      Argos gives every shard the same amount of work, so none holds the others
      back. This suite finishes {formatShare(share)} sooner.
    </Headline>
  );
}

/** Which runs the figures come from, and the ones that check the estimate. */
function getEvidence(suite: BalancedSuite) {
  const {
    balancedSince,
    balancedRuns,
    runsBeforeBalancing: runsBefore,
  } = suite;
  const source = `Median of ${formatCount(balancedRuns.count, "balanced run")}.`;
  if (!balancedSince || !runsBefore || runsBefore.count < MIN_RUNS_BEFORE) {
    return source;
  }
  return `${source} Before balancing started on ${formatDay(new Date(balancedSince))}, the median of ${formatCount(runsBefore.count, "run")} was ${formatDuration(runsBefore.durationMs)}.`;
}
