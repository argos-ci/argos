import { createHash } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import { clamp, countBy, mean, sortBy, sumBy } from "lodash-es";

import type {
  TestCaseKind,
  TestRun,
  TestRunBalancing,
  TestRunShard,
} from "@/database/models";
import { PG_INTEGER_MAX } from "@/database/util/biginteger";

import type { TestCaseExecutionInput } from "./normalize";

export type AnalyzedExecution = Omit<
  TestCaseExecutionInput,
  "key" | "titlePath" | "attempts"
> & { testCaseId: string };

export type AnalyzedShard = Pick<
  TestRunShard,
  "durationMs" | "balanced" | "plannedTestCount"
> & { executions: AnalyzedExecution[] };

type TimedShard = AnalyzedShard & { durationMs: number };

type TestRunAnalysis = Pick<
  TestRun,
  | "balancing"
  | "durationMs"
  | "balancingSavingMs"
  | "duplicateTestCount"
  | "unrunTestCount"
>;

/** What goes whole to a shard: a file, or a test when files are split. */
type Unit = {
  file: string;
  /** `file`, split once: a sort compares it many times. */
  path: string[];
  variant: string | null;
  durationMs: number;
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
  return `${execution.testCaseId}:${execution.repeatIndex}`;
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

/**
 * Whether the tests of a file can go to different shards, as with Playwright's
 * `fullyParallel`: those of some file did. A file is one execution per shard.
 */
function checkAreFilesSplit(shards: AnalyzedShard[]): boolean {
  const fileIds = shards.flatMap((shard) =>
    shard.executions
      .filter((execution) => execution.kind === "file")
      .map((execution) => execution.testCaseId),
  );
  return new Set(fileIds).size < fileIds.length;
}

function getUnits(shard: AnalyzedShard, kind: TestCaseKind): Unit[] {
  const getUnitId = kind === "file" ? getFileId : getExecutionId;
  const ranTestCounts = countBy(
    getTests(shard).filter((test) => test.outcome !== "skipped"),
    getUnitId,
  );
  return shard.executions
    .filter((execution) => execution.kind === kind)
    .map((execution) => ({
      file: execution.file,
      path: execution.file.split("/"),
      variant: execution.variant,
      durationMs: execution.durationMs,
      ranTestCount: ranTestCounts[getUnitId(execution)] ?? 0,
    }));
}

type UnitGroup = { durationMs: number; units: Unit[] };

/** Give each unit in turn to the group with the least work. */
function distribute(units: Unit[], total: number): UnitGroup[] {
  const groups = Array.from({ length: total }, (): UnitGroup => ({
    durationMs: 0,
    units: [],
  }));
  for (const unit of units) {
    const lightest = groups.reduce((a, b) =>
      b.durationMs < a.durationMs ? b : a,
    );
    lightest.durationMs += unit.durationMs;
    lightest.units.push(unit);
  }
  return groups;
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
  /** The order the workers of a shard take its units in. */
  sortForWorkers: (units: Unit[]) => Unit[];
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
    },
  ],
]);

/**
 * Estimate how long a run would have taken with its units planned another way.
 * Only the time its tests take moves between shards: each keeps what it
 * spent on the rest, such as starting a server or running setup projects.
 */
function createEstimator(input: {
  runner: Runner;
  shards: UnitGroup[];
}): (plan: Unit[][]) => number {
  const { runner, shards } = input;
  // Nothing stored gives the number of workers: these are the fewest that run
  // each shard's units in the time it took.
  const concurrency = Math.max(
    ...shards.map(
      (shard) =>
        sumBy(shard.units, (unit) => unit.durationMs) /
        Math.max(1, shard.durationMs),
    ),
  );
  const workers = clamp(Math.ceil(concurrency), 1, MAX_WORKERS);
  const getTestsDuration = (units: Unit[]) =>
    Math.max(
      ...distribute(runner.sortForWorkers(units), workers).map(
        (group) => group.durationMs,
      ),
    );
  const restDurations = shards.map(
    (shard) => shard.durationMs - getTestsDuration(shard.units),
  );
  return (plan) =>
    Math.max(
      ...restDurations.map((restDuration, index) => {
        const units = plan[index];
        invariant(units, "A plan has the units of every shard");
        return restDuration + getTestsDuration(units);
      }),
    );
}

/**
 * The time balancing saved a run, or would have saved it. The latter plans as
 * Argos reporters do (`planShards` in `@argos-ci/core`), but from the durations
 * of the run itself: it is the best balancing could do.
 */
function estimateSaving(input: {
  runner: Runner;
  balancing: "on" | "off";
  shards: TimedShard[];
  durationMs: number;
}): number {
  const { runner, balancing, shards, durationMs } = input;
  const kind = checkAreFilesSplit(shards) ? "test" : "file";
  const shardUnits = shards.map((shard) => ({
    durationMs: shard.durationMs,
    units: getUnits(shard, kind),
  }));
  const units = shardUnits.flatMap((shard) => shard.units);
  const total = shards.length;
  const estimate = createEstimator({ runner, shards: shardUnits });
  if (balancing === "off") {
    const groups = distribute(sortByDuration(units), total);
    return durationMs - estimate(groups.map((group) => group.units));
  }
  const { getShardingOrders, getSize } = runner;
  const estimates = getShardingOrders(units).map((order) =>
    estimate(cut({ units: order, total, getSize })),
  );
  return mean(estimates) - durationMs;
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

/**
 * Check that the shards of a complete run ran each test once, and estimate the
 * time balancing saved it, or would have. No estimate for a run whose tests
 * didn't each run once: its durations are not those of the suite.
 */
export function analyzeTestRun(input: {
  framework: string;
  shards: AnalyzedShard[];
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
    return { ...coverage, durationMs: null, balancingSavingMs: null };
  }
  const durationMs = Math.max(...shards.map((shard) => shard.durationMs));
  if (
    !runner ||
    shards.length < 2 ||
    balancing === "mixed" ||
    duplicateTestCount > 0 ||
    unrunTestCount
  ) {
    return { ...coverage, durationMs, balancingSavingMs: null };
  }
  const saving = estimateSaving({ runner, balancing, shards, durationMs });
  return {
    ...coverage,
    durationMs,
    balancingSavingMs: clamp(
      Math.round(saving),
      -PG_INTEGER_MAX,
      PG_INTEGER_MAX,
    ),
  };
}
