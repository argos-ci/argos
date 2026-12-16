import { createHash } from "node:crypto";
import { invariant } from "@argos/util/invariant";

import type {
  TestCaseKind,
  TestRun,
  TestRunBalancing,
} from "@/database/models";
import { PG_INTEGER_MAX } from "@/database/util/biginteger";

import { clampInt, type TestCaseOutcome } from "./normalize";

export type AnalyzedExecution = {
  testCaseId: string;
  kind: TestCaseKind;
  file: string;
  variant: string | null;
  repeatIndex: number;
  outcome: TestCaseOutcome;
  durationMs: number;
};

export type AnalyzedShard = {
  durationMs: number | null;
  balanced: boolean;
  plannedTestCount: number | null;
  executions: AnalyzedExecution[];
};

type TimedShard = AnalyzedShard & { durationMs: number };

type TestRunAnalysis = Pick<
  TestRun,
  | "balancing"
  | "durationMs"
  | "unbalancedEstimateMs"
  | "balancedEstimateMs"
  | "duplicateTestCount"
  | "unrunTestCount"
>;

/** What goes whole to a shard: a file, or a test when files are split. */
type Unit = {
  file: string;
  variant: string | null;
  durationMs: number;
  /** Skipped tests left out. */
  testCount: number;
};

/** Bounds the work on a report whose durations make no sense. */
const MAX_WORKERS = 128;

function sumBy<T>(items: T[], getValue: (item: T) => number): number {
  return items.reduce((total, item) => total + getValue(item), 0);
}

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

function countDuplicateTests(shards: AnalyzedShard[]): number {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const shard of shards) {
    for (const test of getTests(shard)) {
      const id = getExecutionId(test);
      (seen.has(id) ? duplicates : seen).add(id);
    }
  }
  return duplicates.size;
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
  const seen = new Set<string>();
  return shards.some((shard) =>
    shard.executions.some((execution) => {
      if (execution.kind !== "file") {
        return false;
      }
      const isSplit = seen.has(execution.testCaseId);
      seen.add(execution.testCaseId);
      return isSplit;
    }),
  );
}

function getUnits(shard: AnalyzedShard, kind: TestCaseKind): Unit[] {
  const getFileId = (execution: AnalyzedExecution) =>
    JSON.stringify([execution.variant, execution.file]);
  const testCounts = new Map<string, number>();
  for (const test of getTests(shard)) {
    if (test.outcome !== "skipped") {
      const id = getFileId(test);
      testCounts.set(id, (testCounts.get(id) ?? 0) + 1);
    }
  }
  return shard.executions
    .filter((execution) => execution.kind === kind)
    .map((execution) => ({
      file: execution.file,
      variant: execution.variant,
      durationMs: execution.durationMs,
      testCount:
        kind === "file"
          ? (testCounts.get(getFileId(execution)) ?? 0)
          : Number(execution.outcome !== "skipped"),
    }));
}

function sortByDuration(units: Unit[]): Unit[] {
  return units.toSorted((a, b) => b.durationMs - a.durationMs);
}

/** Give each unit in turn to the group with the least work. */
function distribute(units: Unit[], total: number): Unit[][] {
  const groups = Array.from({ length: total }, () => ({
    durationMs: 0,
    units: [] as Unit[],
  }));
  for (const unit of units) {
    const lightest = groups.reduce((a, b) =>
      b.durationMs < a.durationMs ? b : a,
    );
    lightest.durationMs += unit.durationMs;
    lightest.units.push(unit);
  }
  return groups.map((group) => group.units);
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
  let index = 0;
  let position = 0;
  for (const unit of units) {
    while (index < total - 1 && position >= (shards[index]?.end ?? 0)) {
      index += 1;
    }
    shards[index]?.units.push(unit);
    position += getSize(unit);
  }
  return shards.map((shard) => shard.units);
}

/** The order a directory walk finds files in, each directory sorted. */
function comparePaths(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  const aParts = a.split("/");
  const bParts = b.split("/");
  for (const [index, part] of aParts.entries()) {
    const diff = part.localeCompare(bParts[index] ?? "");
    if (diff !== 0) {
      return diff;
    }
  }
  return aParts.length - bParts.length;
}

/**
 * Project by project, in the order of the files. The report doesn't give the
 * order of the projects, which is that of the config.
 */
function sortByPath(units: Unit[]): Unit[] {
  return units.toSorted(
    (a, b) =>
      (a.variant ?? "").localeCompare(b.variant ?? "") ||
      comparePaths(a.file, b.file),
  );
}

/**
 * Where Vitest's root can be, which reports don't say: the directories that
 * hold every file, the repository's root (an empty string) first.
 */
function getPossibleRoots(units: Unit[]): string[] {
  const [first = [], ...others] = units.map((unit) =>
    unit.file.split("/").slice(0, -1),
  );
  const firstDiff = first.findIndex((part, index) =>
    others.some((directories) => directories[index] !== part),
  );
  const common = firstDiff === -1 ? first : first.slice(0, firstDiff);
  return [
    "",
    ...common.map((_, index) => common.slice(0, index + 1).join("/")),
  ];
}

type Runner = {
  /**
   * How it shards on its own. Several plans when the report leaves out what
   * picks one.
   */
  getPlans: (units: Unit[], total: number) => Unit[][][];
  /** The order the workers of a shard take its units in. */
  sort: (units: Unit[]) => Unit[];
};

/** The runners Argos balances, as their source shards and runs tests. */
const RUNNERS = new Map<string, Runner>([
  [
    "playwright",
    {
      // `filterForShard`: as many tests each. Skipped tests don't count from
      // 1.65, the first version Argos balances.
      getPlans: (units, total) => [
        cut({
          units: sortByPath(units),
          total,
          getSize: (unit) => unit.testCount,
        }),
      ],
      sort: sortByPath,
    },
  ],
  [
    "vitest",
    {
      // `BaseSequencer.shard`: as many files each, in the order of the SHA-1 of
      // their path from the root.
      getPlans: (units, total) =>
        getPossibleRoots(units).map((root) => {
          const hashed = units.map((unit) => {
            const path = root ? unit.file.slice(root.length) : `/${unit.file}`;
            return {
              unit,
              hash: createHash("sha1").update(path).digest("hex"),
            };
          });
          hashed.sort((a, b) =>
            a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0,
          );
          return cut({
            units: hashed.map(({ unit }) => unit),
            total,
            getSize: () => 1,
          });
        }),
      // The largest files first, without the durations of an earlier run.
      sort: sortByDuration,
    },
  ],
]);

/**
 * Estimate how long a run would have taken with its tests planned another way.
 * Only the time its tests take moves between shards: each keeps what it
 * spent on the rest, such as starting a server or running setup projects.
 */
function createEstimator(input: {
  runner: Runner;
  shards: { durationMs: number; units: Unit[] }[];
}): (plan: Unit[][]) => number {
  const { runner, shards } = input;
  // Reports don't give the number of workers: these are the fewest that run
  // each shard's units in the time it took.
  const concurrency = Math.max(
    ...shards.map(
      (shard) =>
        sumBy(shard.units, (unit) => unit.durationMs) /
        Math.max(1, shard.durationMs),
    ),
  );
  const workers = Math.min(Math.max(1, Math.ceil(concurrency)), MAX_WORKERS);
  const getTestsDuration = (units: Unit[]) =>
    Math.max(
      ...distribute(runner.sort(units), workers).map((group) =>
        sumBy(group, (unit) => unit.durationMs),
      ),
    );
  return (plan) =>
    Math.max(
      ...shards.map((shard, index) => {
        const units = plan[index];
        invariant(units, "A plan has the units of every shard");
        return (
          shard.durationMs -
          getTestsDuration(shard.units) +
          getTestsDuration(units)
        );
      }),
    );
}

/**
 * The estimates of a run whose tests each ran once: without balancing when it
 * balanced, with it when it didn't. The latter plans as Argos reporters do
 * (`planShards` in `@argos-ci/core`), but from the durations of the run itself:
 * it is the best balancing could do.
 */
function getEstimates(input: {
  framework: string;
  balancing: TestRunBalancing;
  shards: TimedShard[];
}): Pick<TestRunAnalysis, "unbalancedEstimateMs" | "balancedEstimateMs"> {
  const { framework, balancing, shards } = input;
  const runner = RUNNERS.get(framework);
  if (!runner || shards.length < 2 || balancing === "mixed") {
    return { unbalancedEstimateMs: null, balancedEstimateMs: null };
  }
  const kind = checkAreFilesSplit(shards) ? "test" : "file";
  const shardUnits = shards.map((shard) => ({
    durationMs: shard.durationMs,
    units: getUnits(shard, kind),
  }));
  const units = shardUnits.flatMap((shard) => shard.units);
  const estimate = createEstimator({ runner, shards: shardUnits });
  if (balancing === "off") {
    return {
      unbalancedEstimateMs: null,
      balancedEstimateMs: clampInt(
        estimate(distribute(sortByDuration(units), shards.length)),
        PG_INTEGER_MAX,
      ),
    };
  }
  const plans = runner.getPlans(units, shards.length);
  return {
    unbalancedEstimateMs: clampInt(
      sumBy(plans, estimate) / plans.length,
      PG_INTEGER_MAX,
    ),
    balancedEstimateMs: null,
  };
}

/**
 * Check that the shards of a complete run ran each test once, and estimate the
 * time balancing saved it, or would save it. No estimate for a run whose tests
 * didn't each run once: its durations are not those of the suite.
 */
export function analyzeTestRun(input: {
  framework: string;
  shards: AnalyzedShard[];
}): TestRunAnalysis {
  const { framework } = input;
  const balancing = getBalancing(input.shards);
  const unrunTestCount = countUnrunTests(input.shards);
  const setupVariants =
    framework === "playwright"
      ? getSetupVariants(input.shards)
      : new Set<string | null>();
  const shards = input.shards.map((shard) => ({
    ...shard,
    executions: shard.executions.filter(
      (execution) => !setupVariants.has(execution.variant),
    ),
  }));
  const duplicateTestCount = countDuplicateTests(shards);
  const timedShards = shards.filter(
    (shard): shard is TimedShard => shard.durationMs !== null,
  );
  const isTimed = timedShards.length === shards.length;
  return {
    balancing,
    durationMs: isTimed
      ? Math.max(...timedShards.map((shard) => shard.durationMs))
      : null,
    duplicateTestCount,
    unrunTestCount,
    ...(isTimed && duplicateTestCount === 0 && !unrunTestCount
      ? getEstimates({ framework, balancing, shards: timedShards })
      : { unbalancedEstimateMs: null, balancedEstimateMs: null }),
  };
}
