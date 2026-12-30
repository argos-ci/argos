import { createHash } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import { clamp, mean, min, minBy, sortBy, sumBy } from "lodash-es";

import type {
  ShardSplit,
  TestRun,
  TestRunBalancing,
  TestRunShard,
} from "@/database/models";
import { PG_INTEGER_MAX } from "@/database/util/biginteger";

import type { TestCaseExecutionInput } from "./normalize";

export type AnalyzedExecution = Omit<
  TestCaseExecutionInput,
  "titlePath" | "attempts"
>;

export type AnalyzedShard = Pick<
  TestRunShard,
  "durationMs" | "balanced" | "plannedTestCount"
> & { executions: AnalyzedExecution[] };

type TimedShard = AnalyzedShard & { durationMs: number };

/** What each file and test takes in other runs, by the key of its test case. */
export type UsualDurations = ReadonlyMap<string, number>;

type TestRunAnalysis = Pick<
  TestRun,
  | "balancing"
  | "durationMs"
  | "balancingSavingMs"
  | "duplicateTestCount"
  | "unrunTestCount"
  | "shardSplits"
>;

/** What goes whole to a worker: a file, or a test of a file that is split. */
type Unit = {
  file: string;
  /** `file`, split once: a sort compares it many times. */
  path: string[];
  variant: string | null;
  durationMs: number;
  /** What it takes in other runs, null when it is new. */
  usualDurationMs: number | null;
  passed: boolean;
  /** When its first test started, null when none ran or no report says. */
  startMs: number | null;
  /** Skipped tests left out. */
  ranTestCount: number;
};

/** Bounds the work on a report whose durations make no sense. */
const MAX_WORKERS = 128;

function getBalancing(shards: AnalyzedShard[]): TestRunBalancing {
  const balancedCount = shards.filter((shard) => shard.balanced).length;
  if (balancedCount === 0) {
    return "off";
  }
  return balancedCount === shards.length ? "on" : "mixed";
}

function getTests(shard: AnalyzedShard): AnalyzedExecution[] {
  return shard.executions.filter((execution) => execution.kind === "test");
}

function getExecutionId(execution: AnalyzedExecution): string {
  return `${execution.key}:${execution.repeatIndex}`;
}

function getFileId(execution: AnalyzedExecution): string {
  return JSON.stringify([execution.variant, execution.file]);
}

function countDuplicateTests(shards: AnalyzedShard[]): number {
  const runs = Map.groupBy(shards.flatMap(getTests), getExecutionId);
  return Array.from(runs.values()).filter((tests) => tests.length > 1).length;
}

function countUnrunTests(shards: AnalyzedShard[]): number | null {
  let count = 0;
  for (const shard of shards) {
    if (shard.plannedTestCount === null) {
      return null;
    }
    count += Math.max(0, shard.plannedTestCount - getTests(shard).length);
  }
  return count;
}

function checkRan(execution: AnalyzedExecution): boolean {
  return execution.outcome !== "skipped";
}

/** The most tests that ran at once. */
function countParallelTests(tests: AnalyzedExecution[]): number {
  const changes: { at: number; by: 1 | -1 }[] = [];
  for (const { startMs, durationMs } of tests.filter(checkRan)) {
    if (startMs !== null && durationMs > 0) {
      changes.push(
        { at: startMs, by: 1 },
        { at: startMs + durationMs, by: -1 },
      );
    }
  }
  // A test that starts as another ends doesn't run with it.
  changes.sort((a, b) => a.at - b.at || a.by - b.by);
  let running = 0;
  let most = 0;
  for (const { by } of changes) {
    running += by;
    most = Math.max(most, running);
  }
  return most;
}

/**
 * The workers of a shard, as many as ran tests at once. Null when the times of
 * the tests don't tell: the only place that decides whether to trust them.
 */
function measureWorkerCount(
  runner: Runner,
  shards: AnalyzedShard[],
): number | null {
  const tests = shards.map(getTests);
  return runner.runsOneTestPerWorker &&
    tests.flat().every((test) => test.startMs !== null || !checkRan(test))
    ? Math.max(...tests.map(countParallelTests))
    : null;
}

/**
 * The files whose tests don't run one after the other, as with Playwright's
 * `fullyParallel`: several shards ran some, or several workers. The others go
 * whole to a worker, however long they are.
 */
function getSplitFiles(
  shards: AnalyzedShard[],
  measuredWorkers: number | null,
): Set<string> {
  // On a single worker, the tests of any file run one after the other.
  const tellsFilesApart = measuredWorkers !== null && measuredWorkers > 1;
  const splitFiles = new Set<string>();
  const seenFiles = new Set<string>();
  for (const shard of shards) {
    for (const [fileId, tests] of Map.groupBy(getTests(shard), getFileId)) {
      if (
        seenFiles.has(fileId) ||
        (tellsFilesApart && countParallelTests(tests) > 1)
      ) {
        splitFiles.add(fileId);
      }
      seenFiles.add(fileId);
    }
  }
  // Untold, the files several shards ran speak for all: `fullyParallel` is set
  // for a whole suite more often than for a file.
  return tellsFilesApart || splitFiles.size === 0 ? splitFiles : seenFiles;
}

function createUnit(
  execution: AnalyzedExecution,
  tests: AnalyzedExecution[],
  usualDurations: UsualDurations,
): Unit {
  const { file, variant, durationMs } = execution;
  const ranTests = tests.filter(checkRan);
  return {
    file,
    path: file.split("/"),
    variant,
    durationMs,
    usualDurationMs: usualDurations.get(execution.key) ?? null,
    passed: execution.outcome === "passed",
    startMs: min(ranTests.map((test) => test.startMs)) ?? null,
    ranTestCount: ranTests.length,
  };
}

function getUnits(
  shard: AnalyzedShard,
  splitFiles: Set<string>,
  usualDurations: UsualDurations,
): Unit[] {
  const testsByFile = Map.groupBy(getTests(shard), getFileId);
  return shard.executions
    .filter((execution) => execution.kind === "file")
    .flatMap((file) => {
      const fileId = getFileId(file);
      const tests = testsByFile.get(fileId) ?? [];
      return splitFiles.has(fileId)
        ? tests.map((test) => createUnit(test, [test], usualDurations))
        : [createUnit(file, tests, usualDurations)];
    });
}

/**
 * How much longer than usual the machine of a shard takes: 1.5 when what takes
 * 10 seconds in other runs took 15. The median of its units, each counting for
 * as long as it usually takes: a short one varies more, and a file whose tests
 * changed says nothing about the machine. Null when no unit tells.
 */
function measureSlowness(units: Unit[]): number | null {
  const ratios = units.flatMap(({ passed, durationMs, usualDurationMs }) =>
    passed && durationMs > 0 && usualDurationMs
      ? [{ ratio: durationMs / usualDurationMs, weight: usualDurationMs }]
      : [],
  );
  ratios.sort((a, b) => a.ratio - b.ratio);
  const half = sumBy(ratios, "weight") / 2;
  let position = 0;
  for (const { ratio, weight } of ratios) {
    position += weight;
    if (position >= half) {
      return ratio;
    }
  }
  return null;
}

/** Units that run together, and the time they take. */
type UnitGroup = { durationMs: number; units: Unit[] };

/** Give each unit in turn to the group with the least work. */
function distribute(
  units: Unit[],
  total: number,
  getDuration = (unit: Unit) => unit.durationMs,
): UnitGroup[] {
  const groups = Array.from({ length: total }, (): UnitGroup => ({
    durationMs: 0,
    units: [],
  }));
  for (const unit of units) {
    const lightest = groups.reduce((a, b) =>
      b.durationMs < a.durationMs ? b : a,
    );
    lightest.durationMs += getDuration(unit);
    lightest.units.push(unit);
  }
  return groups;
}

/**
 * The shards Argos reporters would have planned (`planShards` in
 * `@argos-ci/core`): from what units usually take, as they can't know what they
 * will take in the run. A new one counts as the median of the others.
 */
function planShards(units: Unit[], total: number): Unit[][] {
  const known = units
    .flatMap(({ usualDurationMs }) => usualDurationMs ?? [])
    .toSorted((a, b) => a - b);
  const median = known[Math.floor(known.length / 2)] ?? 0;
  const getCost = (unit: Unit) => Math.max(1, unit.usualDurationMs ?? median);
  return distribute(
    units.toSorted((a, b) => getCost(b) - getCost(a)),
    total,
    getCost,
  ).map((group) => group.units);
}

/**
 * Cut a list of units into shards of equal size. A unit across two shards goes
 * to the one it starts in, and the first shards take the remainder.
 */
function cut(input: {
  units: Unit[];
  total: number;
  getSize: (unit: Unit) => number;
}): Unit[][] {
  const { units, total, getSize } = input;
  const size = sumBy(units, getSize);
  const shards = Array.from({ length: total }, (_, index) => ({
    end:
      Math.floor(size / total) * (index + 1) +
      Math.min(index + 1, size % total),
    units: [] as Unit[],
  }));
  let position = 0;
  for (const unit of units) {
    const start = position;
    // Skipped tests at the end of the list start past the last shard.
    const shard = shards.find(({ end }) => start < end) ?? shards.at(-1);
    invariant(shard, "Units are cut into no shards");
    shard.units.push(unit);
    position += getSize(unit);
  }
  return shards.map((shard) => shard.units);
}

function sortByDuration(units: Unit[]): Unit[] {
  return units.toSorted((a, b) => b.durationMs - a.durationMs);
}

/** The order a directory walk finds files in, each directory sorted. */
function compareFiles(a: Unit, b: Unit): number {
  if (a.file === b.file) {
    return 0;
  }
  for (const [index, part] of a.path.entries()) {
    const diff = part.localeCompare(b.path[index] ?? "");
    if (diff !== 0) {
      return diff;
    }
  }
  return a.path.length - b.path.length;
}

/**
 * Project by project, in the order of the files. The report doesn't give the
 * order of the projects, which is that of the config.
 */
function sortByFile(units: Unit[]): Unit[] {
  return units.toSorted(
    (a, b) =>
      (a.variant ?? "").localeCompare(b.variant ?? "") || compareFiles(a, b),
  );
}

/** In the order of the SHA-1 of their path from `root`. */
function sortByHash(units: Unit[], root: string): Unit[] {
  return sortBy(units, (unit) =>
    createHash("sha1")
      .update(`/${unit.file.slice(root.length)}`)
      .digest("hex"),
  );
}

/**
 * Where Vitest's root can be, which reports don't say: the directories that
 * hold every file, the repository's root (an empty string) first.
 */
function getPossibleRoots(units: Unit[]): string[] {
  const directories = units[0]?.path.slice(0, -1) ?? [];
  const roots = directories.map(
    (_, index) => `${directories.slice(0, index + 1).join("/")}/`,
  );
  return [
    "",
    ...roots.filter((root) => units.every(({ file }) => file.startsWith(root))),
  ];
}

/**
 * Playwright's setup and teardown projects, which it runs in full on every
 * shard that needs them instead of sharding them. Reports don't tell them
 * apart, so they are the projects of which several shards ran the same tests.
 */
function getSetupVariants(shards: AnalyzedShard[]): Set<string | null> {
  const ranByVariant = new Map<string | null, Set<string>[]>();
  for (const shard of shards) {
    const byVariant = Map.groupBy(getTests(shard), (test) => test.variant);
    for (const [variant, tests] of byVariant) {
      const ran = ranByVariant.get(variant) ?? [];
      ran.push(new Set(tests.map(getExecutionId)));
      ranByVariant.set(variant, ran);
    }
  }
  const setupVariants = new Set<string | null>();
  for (const [variant, [first, ...others]] of ranByVariant) {
    if (
      first &&
      others.length > 0 &&
      others.every((ran) => ran.size === first.size && ran.isSubsetOf(first))
    ) {
      setupVariants.add(variant);
    }
  }
  return setupVariants;
}

type Runner = {
  /**
   * The order it cuts units into shards in. Several when the report leaves out
   * what picks one.
   */
  getShardingOrders: (units: Unit[]) => Unit[][];
  /** What it gives every shard as much of. */
  getSize: (unit: Unit) => number;
  /** The order the workers of a shard take its units in, left to the runner. */
  sortForWorkers: (units: Unit[]) => Unit[];
  /**
   * Whether the times of its tests tell its workers apart. Those of one file
   * can overlap on a Vitest worker (`test.concurrent`).
   */
  runsOneTestPerWorker: boolean;
  /** The variants it doesn't shard. */
  getSetupVariants?: (shards: AnalyzedShard[]) => Set<string | null>;
};

/** The runners Argos balances, as their source shards and runs tests. */
const RUNNERS = new Map<string, Runner>([
  [
    "playwright",
    {
      // `filterForShard`: as many tests each. Skipped tests don't count from
      // 1.65, the first version Argos balances.
      getShardingOrders: (units) => [sortByFile(units)],
      getSize: (unit) => unit.ranTestCount,
      sortForWorkers: sortByFile,
      runsOneTestPerWorker: true,
      getSetupVariants,
    },
  ],
  [
    "vitest",
    {
      // `BaseSequencer.shard`: as many files each.
      getShardingOrders: (units) =>
        getPossibleRoots(units).map((root) => sortByHash(units, root)),
      getSize: () => 1,
      // The largest files first, without the durations of an earlier run.
      sortForWorkers: sortByDuration,
      runsOneTestPerWorker: false,
    },
  ],
]);

/** The fewest workers that run each shard's units in the time it took. */
function inferWorkerCount(shards: UnitGroup[]): number {
  return Math.max(
    ...shards.map((shard) =>
      Math.ceil(
        sumBy(shard.units, (unit) => unit.durationMs) /
          Math.max(1, shard.durationMs),
      ),
    ),
  );
}

/** A shard as it ran. */
type RanShard = {
  durationMs: number;
  /**
   * In the order the workers took them, with the durations of a machine of the
   * usual speed.
   */
  units: Unit[];
  /** Of its own machine: see `measureSlowness`. */
  slowness: number;
};

/**
 * Estimate how long a run would have taken with its units planned another way:
 * those of each shard, in the order its workers take them. Only the time its
 * tests take moves between shards: each keeps what it spent on the rest, such
 * as starting a server or running setup projects, and its machine. A unit moved
 * to a slower one takes longer there: left as it ran, the time a slow machine
 * costs would count as balancing's.
 */
function createEstimator(input: {
  shards: RanShard[];
  workers: number;
}): (plan: Unit[][]) => number {
  const { shards, workers } = input;
  const getTestsDuration = (units: Unit[], slowness: number) => {
    const groups = distribute(units, workers);
    return Math.max(...groups.map((group) => group.durationMs)) * slowness;
  };
  const restDurations = shards.map(
    ({ durationMs, units, slowness }) =>
      durationMs - getTestsDuration(units, slowness),
  );
  return (plan) =>
    Math.max(
      ...shards.map(({ slowness }, index) => {
        const units = plan[index];
        const restDuration = restDurations[index];
        invariant(
          units && restDuration !== undefined,
          "A plan has the units of every shard",
        );
        return restDuration + getTestsDuration(units, slowness);
      }),
    );
}

/** The time the tests of each shard take, split by Argos and by the runner. */
function getShardSplits(
  balanced: Unit[][],
  unbalanced: Unit[][],
): ShardSplit[] {
  const getDuration = (units: Unit[] | undefined) =>
    clamp(Math.round(sumBy(units, "durationMs")), 0, PG_INTEGER_MAX);
  return balanced.map((units, index) => ({
    balancedMs: getDuration(units),
    unbalancedMs: getDuration(unbalanced[index]),
  }));
}

/**
 * The time balancing saved a run, or would have saved it. Null when nothing in
 * it ran before: the time its machines cost can't be told from balancing's.
 */
function estimateSaving(input: {
  runner: Runner;
  balancing: "on" | "off";
  shards: TimedShard[];
  durationMs: number;
  usualDurations: UsualDurations;
}): { savingMs: number; shardSplits: ShardSplit[] } | null {
  const { runner, balancing, shards, durationMs, usualDurations } = input;
  const { getShardingOrders, getSize, sortForWorkers } = runner;
  const measuredWorkers = measureWorkerCount(runner, shards);
  const splitFiles = getSplitFiles(shards, measuredWorkers);
  const shardUnits = shards.map((shard) => {
    const units = getUnits(shard, splitFiles, usualDurations);
    return {
      durationMs: shard.durationMs,
      units,
      slowness: measureSlowness(units),
    };
  });
  if (shardUnits.every((shard) => shard.slowness === null)) {
    return null;
  }
  // Argos reporters start the longest files first when they balance Playwright,
  // from 8.3: the order is the runner's own only when nothing tells.
  const sortAsRun =
    measuredWorkers === null
      ? sortForWorkers
      : (units: Unit[]) => sortBy(units, (unit) => unit.startMs);
  const ranShards = shardUnits.map((shard): RanShard => {
    // Of a shard that ran nothing known, the machine is taken as a usual one.
    const slowness = shard.slowness ?? 1;
    return {
      durationMs: shard.durationMs,
      units: sortAsRun(shard.units).map((unit) => ({
        ...unit,
        durationMs: unit.durationMs / slowness,
      })),
      slowness,
    };
  });
  const ranPlan = ranShards.map((shard) => shard.units);
  const units = ranPlan.flat();
  const total = shards.length;
  const estimate = createEstimator({
    shards: ranShards,
    workers: clamp(
      measuredWorkers ?? inferWorkerCount(shardUnits),
      1,
      MAX_WORKERS,
    ),
  });
  if (balancing === "off") {
    const balancedPlan = planShards(units, total);
    return {
      savingMs: durationMs - estimate(balancedPlan),
      shardSplits: getShardSplits(balancedPlan, ranPlan),
    };
  }
  const runnerPlans = getShardingOrders(units).map((order) => {
    const plan = cut({ units: order, total, getSize }).map(sortForWorkers);
    return { plan, durationMs: estimate(plan) };
  });
  const runnerDurationMs = mean(runnerPlans.map((plan) => plan.durationMs));
  // One of the orders the runner may have used, not a mix of them: averaged,
  // their shards would look more even than any of them is.
  const typical = minBy(runnerPlans, (plan) =>
    Math.abs(plan.durationMs - runnerDurationMs),
  );
  invariant(typical, "A runner has no order to cut units in");
  return {
    savingMs: runnerDurationMs - durationMs,
    shardSplits: getShardSplits(ranPlan, typical.plan),
  };
}

/**
 * Whether a row of `test_runs` took the time its suite takes: not when it was
 * stopped, or when its shards didn't split the tests the same way. Keep it in
 * sync with the runs `analyzeTestRun` estimates no saving for.
 */
export const REPRESENTATIVE_RUN_SQL = `(
  "durationMs" IS NOT NULL
  AND balancing IN ('on', 'off')
  AND "duplicateTestCount" = 0
  AND coalesce("unrunTestCount", 0) = 0
)`;

/** Whether a row of `test_runs` balanced at least some of its shards. */
export const BALANCED_RUN_SQL = `(balancing IN ('on', 'mixed'))`;

/**
 * The duration of a run's fastest shard: its `durationMs` is its slowest's.
 * Takes the column holding the run's id, written into the SQL as is: a literal
 * type, so a value can't reach it.
 */
export function getFastestShardSql(idColumn: "runs.id" | "test_runs.id") {
  return `(SELECT min("durationMs") FROM test_run_shards WHERE "testRunId" = ${idColumn})`;
}

/**
 * Check that the shards of a complete run ran each test once, and estimate the
 * time balancing saved it, or would have. No estimate for a run whose tests
 * didn't each run once: its durations are not those of the suite.
 */
export function analyzeTestRun(input: {
  framework: string;
  shards: AnalyzedShard[];
  usualDurations: UsualDurations;
}): TestRunAnalysis {
  const runner = RUNNERS.get(input.framework);
  const setupVariants = runner?.getSetupVariants?.(input.shards);
  const shards = input.shards.map((shard) => ({
    ...shard,
    executions: shard.executions.filter(
      (execution) => !setupVariants?.has(execution.variant),
    ),
  }));
  const balancing = getBalancing(shards);
  const duplicateTestCount = countDuplicateTests(shards);
  const unrunTestCount = countUnrunTests(input.shards);
  const coverage = { balancing, duplicateTestCount, unrunTestCount };
  if (
    !shards.every((shard): shard is TimedShard => shard.durationMs !== null)
  ) {
    return {
      ...coverage,
      durationMs: null,
      balancingSavingMs: null,
      shardSplits: null,
    };
  }
  const durationMs = Math.max(...shards.map((shard) => shard.durationMs));
  if (
    !runner ||
    shards.length < 2 ||
    balancing === "mixed" ||
    duplicateTestCount > 0 ||
    unrunTestCount
  ) {
    return {
      ...coverage,
      durationMs,
      balancingSavingMs: null,
      shardSplits: null,
    };
  }
  const estimate = estimateSaving({
    runner,
    balancing,
    shards,
    durationMs,
    usualDurations: input.usualDurations,
  });
  return {
    ...coverage,
    durationMs,
    balancingSavingMs: estimate
      ? clamp(Math.round(estimate.savingMs), -PG_INTEGER_MAX, PG_INTEGER_MAX)
      : null,
    shardSplits: estimate?.shardSplits ?? null,
  };
}
