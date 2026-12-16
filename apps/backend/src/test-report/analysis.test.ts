import { describe, expect, test } from "vitest";
import {
  BaseSequencer,
  type TestSpecification,
  type Vitest,
} from "vitest/node";

import {
  analyzeTestRun,
  type AnalyzedExecution,
  type AnalyzedShard,
} from "./analysis";

type FileTests = {
  file: string;
  variant?: string;
  /** The duration of each test. `null` for a skipped one. */
  tests: (number | null)[];
  /** The number of its first test, when another shard ran the others. */
  from?: number;
};

function getFileExecutions(input: FileTests): AnalyzedExecution[] {
  const { file, variant = null, tests, from = 1 } = input;
  const base = { file, variant, repeatIndex: 0 };
  const id = `${variant}/${file}`;
  return [
    {
      ...base,
      testCaseId: id,
      kind: "file",
      outcome: "passed",
      durationMs: tests.reduce<number>((sum, ms) => sum + (ms ?? 0), 0),
    },
    ...tests.map((durationMs, index): AnalyzedExecution => ({
      ...base,
      testCaseId: `${id}/${from + index}`,
      kind: "test",
      outcome: durationMs === null ? "skipped" : "passed",
      durationMs: durationMs ?? 0,
    })),
  ];
}

function createShard(
  durationMs: number | null,
  files: FileTests[],
  options: Partial<Pick<AnalyzedShard, "balanced" | "plannedTestCount">> = {},
): AnalyzedShard {
  return {
    durationMs,
    balanced: false,
    plannedTestCount: files.flatMap((file) => file.tests).length,
    executions: files.flatMap(getFileExecutions),
    ...options,
  };
}

function createBalancedShard(durationMs: number | null, files: FileTests[]) {
  return createShard(durationMs, files, { balanced: true });
}

const noEstimates = { unbalancedEstimateMs: null, balancedEstimateMs: null };

describe("analyzeTestRun", () => {
  test("estimates a run without balancing as if it had balanced", () => {
    expect(
      analyzeTestRun({
        framework: "playwright",
        shards: [
          createShard(230, [
            { file: "a.spec.ts", tests: [100] },
            { file: "b.spec.ts", tests: [100] },
          ]),
          createShard(50, [
            { file: "c.spec.ts", tests: [10] },
            { file: "d.spec.ts", tests: [10] },
          ]),
        ],
      }),
    ).toEqual({
      balancing: "off",
      durationMs: 230,
      unbalancedEstimateMs: null,
      // Each shard keeps the 30 it spent outside its tests.
      balancedEstimateMs: 140,
      duplicateTestCount: 0,
      unrunTestCount: 0,
    });
  });

  test("estimates a balanced run as Playwright would have sharded it", () => {
    expect(
      analyzeTestRun({
        framework: "playwright",
        shards: [
          createBalancedShard(140, [
            { file: "e2e/b.spec.ts", tests: [100] },
            { file: "e2e/z/d.spec.ts", tests: [5, 5] },
          ]),
          createBalancedShard(140, [
            // Before `e2e/b.spec.ts`: directories are sorted with the files.
            { file: "e2e/a/z.spec.ts", tests: [100, null, null] },
            { file: "e2e/c.spec.ts", tests: [10] },
          ]),
        ],
      }),
    ).toEqual({
      balancing: "on",
      durationMs: 140,
      // 5 tests that aren't skipped: the first shard takes 3 of them, a, b, c.
      unbalancedEstimateMs: 240,
      balancedEstimateMs: null,
      duplicateTestCount: 0,
      unrunTestCount: 0,
    });
  });

  test("moves single tests when a file is split between shards", () => {
    expect(
      analyzeTestRun({
        framework: "playwright",
        shards: [
          createShard(400, [{ file: "a.spec.ts", tests: [100, 100, 200] }]),
          createShard(100, [
            { file: "a.spec.ts", tests: [50], from: 4 },
            { file: "b.spec.ts", tests: [50, 0] },
          ]),
        ],
      }),
    ).toMatchObject({ balancedEstimateMs: 250, duplicateTestCount: 0 });
  });

  test("shares the units of a shard between its workers", () => {
    expect(
      analyzeTestRun({
        framework: "playwright",
        shards: [
          // 400 of tests in 210: two workers.
          createShard(210, [
            { file: "a.spec.ts", tests: [200] },
            { file: "b.spec.ts", tests: [100] },
            { file: "c.spec.ts", tests: [100] },
          ]),
          createShard(30, [{ file: "d.spec.ts", tests: [20] }]),
        ],
      }),
      // A file can't take less than itself, however the shards are balanced.
    ).toMatchObject({ durationMs: 210, balancedEstimateMs: 210 });
  });

  test("orders files as Vitest does", async () => {
    const files = Array.from({ length: 11 }, (_, index) => ({
      file: `${index % 2 ? "src" : "lib"}/${index}.test.ts`,
      tests: [2 ** index],
    }));
    const shards = [files.slice(0, 4), files.slice(4, 8), files.slice(8)];
    const getDuration = (shard: { tests: number[] }[]) =>
      shard.reduce((sum, { tests }) => sum + (tests[0] ?? 0), 0);
    const ownShards = await Promise.all(
      shards.map(async (_, index) => {
        const sequencer = new BaseSequencer({
          config: {
            root: "/repo",
            shard: { index: index + 1, count: shards.length },
          },
        } as unknown as Vitest);
        const specs = await sequencer.shard(
          files.map(
            ({ file }) => ({ moduleId: `/repo/${file}` }) as TestSpecification,
          ),
        );
        return specs.map((spec) => {
          const file = files.find(
            ({ file }) => `/repo/${file}` === spec.moduleId,
          );
          return file ?? { tests: [] };
        });
      }),
    );

    expect(
      analyzeTestRun({
        framework: "vitest",
        shards: shards.map((shard) =>
          createBalancedShard(getDuration(shard), shard),
        ),
      }),
    ).toMatchObject({
      unbalancedEstimateMs: Math.max(...ownShards.map(getDuration)),
    });
  });

  test("leaves setup projects on every shard", () => {
    const setup = { file: "auth.setup.ts", variant: "setup", tests: [30] };
    expect(
      analyzeTestRun({
        framework: "playwright",
        shards: [
          createShard(130, [
            setup,
            { file: "a.spec.ts", variant: "chromium", tests: [50] },
            { file: "b.spec.ts", variant: "chromium", tests: [50] },
          ]),
          createShard(30, [setup]),
        ],
      }),
    ).toMatchObject({ balancedEstimateMs: 80, duplicateTestCount: 0 });
  });

  test("flags a run where one shard fell back to the runner's sharding", () => {
    expect(
      analyzeTestRun({
        framework: "playwright",
        shards: [
          createBalancedShard(110, [
            { file: "a.spec.ts", tests: [100] },
            { file: "d.spec.ts", tests: [10] },
          ]),
          // Balanced, it would have run b and c: b ran nowhere.
          createShard(20, [
            { file: "c.spec.ts", tests: [10] },
            { file: "d.spec.ts", tests: [10] },
          ]),
        ],
      }),
    ).toEqual({
      balancing: "mixed",
      durationMs: 110,
      ...noEstimates,
      duplicateTestCount: 1,
      unrunTestCount: 0,
    });
  });

  test("doesn't estimate a run that was stopped", () => {
    const files = [{ file: "a.spec.ts", tests: [100] }];
    expect(
      analyzeTestRun({
        framework: "playwright",
        shards: [
          createShard(100, files, { plannedTestCount: 3 }),
          createShard(10, [{ file: "b.spec.ts", tests: [10] }]),
        ],
      }),
    ).toMatchObject({ ...noEstimates, durationMs: 100, unrunTestCount: 2 });
  });

  test.for([
    { name: "one shard", framework: "playwright", total: 1, durationMs: 10 },
    {
      name: "a runner Argos can't balance",
      framework: "jest",
      total: 2,
      durationMs: 10,
    },
    {
      name: "a shard without a duration",
      framework: "playwright",
      total: 2,
      durationMs: null,
    },
  ])("doesn't estimate $name", ({ framework, total, durationMs }) => {
    expect(
      analyzeTestRun({
        framework,
        shards: Array.from({ length: total }, (_, index) =>
          createShard(durationMs, [{ file: `${index}.test.ts`, tests: [10] }]),
        ),
      }),
    ).toMatchObject({ ...noEstimates, balancing: "off", durationMs });
  });

  test("takes reports whose durations make no sense", () => {
    const max = 2_147_483_647;
    expect(
      analyzeTestRun({
        framework: "vitest",
        shards: [
          createShard(0, [
            { file: "a.test.ts", tests: [max] },
            { file: "b.test.ts", tests: [max] },
          ]),
          createShard(max, []),
        ],
      }),
    ).toMatchObject({ durationMs: max, balancedEstimateMs: max });
  });
});
