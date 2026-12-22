import { sum } from "lodash-es";
import { describe, expect, test } from "vitest";
import {
  BaseSequencer,
  type TestSpecification,
  type Vitest,
} from "vitest/node";

import { PG_INTEGER_MAX } from "@/database/util/biginteger";

import {
  analyzeTestRun,
  type AnalyzedExecution,
  type AnalyzedShard,
  type UsualDurations,
} from "./analysis";

type FileTests = {
  file: string;
  variant?: string;
  /** The duration of each test. `null` for a skipped one. */
  tests: (number | null)[];
  /** The number of its first test, when another shard ran the others. */
  from?: number;
  /** When its first test started, the others one after the other. */
  startMs?: number;
};

function getFileExecutions(input: FileTests): AnalyzedExecution[] {
  const { file, variant = null, tests, from = 1, startMs } = input;
  const base = { file, variant, repeatIndex: 0 };
  const id = `${variant}/${file}`;
  const getDuration = (durations: (number | null)[]) =>
    sum(durations.map((durationMs) => durationMs ?? 0));
  return [
    {
      ...base,
      key: id,
      kind: "file",
      outcome: "passed",
      durationMs: getDuration(tests),
      startMs: null,
    },
    ...tests.map((durationMs, index): AnalyzedExecution => ({
      ...base,
      key: `${id}/${from + index}`,
      kind: "test",
      outcome: durationMs === null ? "skipped" : "passed",
      durationMs: durationMs ?? 0,
      startMs:
        startMs === undefined
          ? null
          : startMs + getDuration(tests.slice(0, index)),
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

/** Files and tests that usually take as long as they did, unless told. */
function analyze(input: {
  framework: string;
  shards: AnalyzedShard[];
  usualDurations?: UsualDurations;
}) {
  const executions = input.shards.flatMap((shard) => shard.executions);
  const usualDurations = new Map(
    Array.from(
      Map.groupBy(executions, (execution) => execution.key),
      ([key, runs]) => [key, sum(runs.map((run) => run.durationMs))],
    ),
  );
  return analyzeTestRun({ usualDurations, ...input });
}

/** What files of one test usually take, by the name of the file. */
function getUsualDurations(files: Record<string, number>): UsualDurations {
  return new Map(
    Object.entries(files).flatMap(([file, durationMs]) =>
      getFileExecutions({ file, tests: [durationMs] }).map(
        ({ key }) => [key, durationMs] as const,
      ),
    ),
  );
}

describe("analyzeTestRun", () => {
  test("estimates what balancing would have saved a run without it", () => {
    expect(
      analyze({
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
      // 140 when balanced: each shard keeps the 30 it spent outside its tests.
      balancingSavingMs: 90,
      duplicateTestCount: 0,
      unrunTestCount: 0,
      shardSplits: [
        { balancedMs: 110, unbalancedMs: 200 },
        { balancedMs: 110, unbalancedMs: 20 },
      ],
    });
  });

  test("estimates what balancing saved from how Playwright shards", () => {
    expect(
      analyze({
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
      // 5 tests that aren't skipped: Playwright gives 3 of them, a, b and c, to
      // the first shard, which takes 240.
      balancingSavingMs: 100,
      duplicateTestCount: 0,
      unrunTestCount: 0,
      shardSplits: [
        { balancedMs: 110, unbalancedMs: 210 },
        { balancedMs: 110, unbalancedMs: 10 },
      ],
    });
  });

  test.for([
    { balanced: false, files: ["ab", "cd"] },
    { balanced: true, files: ["ad", "bc"] },
  ])(
    "doesn't take a slow machine for balancing (balanced: $balanced)",
    ({ balanced, files }) => {
      const createFiles = (names: string, durationMs: number) =>
        Array.from(names, (name) => ({
          file: `${name}.spec.ts`,
          tests: [durationMs],
        }));
      const [first = "", second = ""] = files;
      expect(
        analyze({
          framework: "playwright",
          shards: [
            createShard(20, createFiles(first, 10), { balanced }),
            createShard(30, createFiles(second, 15), { balanced }),
          ],
          usualDurations: getUsualDurations({
            "a.spec.ts": 10,
            "b.spec.ts": 10,
            "c.spec.ts": 10,
            "d.spec.ts": 10,
          }),
        }),
        // Two files each either way: the slow machine takes 30 for any two.
      ).toMatchObject({
        durationMs: 30,
        balancingSavingMs: 0,
        shardSplits: [
          { balancedMs: 20, unbalancedMs: 20 },
          { balancedMs: 20, unbalancedMs: 20 },
        ],
      });
    },
  );

  test("plans a balanced run from what its files usually take", () => {
    expect(
      analyze({
        framework: "playwright",
        shards: [
          createShard(120, [
            // Five times as long as usual, which no plan could know.
            { file: "a.spec.ts", tests: [100] },
            { file: "b.spec.ts", tests: [20] },
          ]),
          createShard(40, [
            { file: "c.spec.ts", tests: [20] },
            { file: "d.spec.ts", tests: [20] },
          ]),
        ],
        usualDurations: getUsualDurations({
          "a.spec.ts": 20,
          "b.spec.ts": 20,
          "c.spec.ts": 20,
          "d.spec.ts": 20,
        }),
      }),
    ).toMatchObject({ durationMs: 120, balancingSavingMs: 0 });
  });

  test("doesn't estimate a run whose files ran in no other", () => {
    expect(
      analyze({
        framework: "playwright",
        shards: [
          createShard(100, [{ file: "a.spec.ts", tests: [100] }]),
          createShard(10, [{ file: "b.spec.ts", tests: [10] }]),
        ],
        usualDurations: new Map(),
      }),
    ).toMatchObject({ durationMs: 100, balancingSavingMs: null });
  });

  test("moves single tests when a file is split between shards", () => {
    expect(
      analyze({
        framework: "playwright",
        shards: [
          createShard(400, [{ file: "a.spec.ts", tests: [100, 100, 200] }]),
          createShard(100, [
            { file: "a.spec.ts", tests: [50], from: 4 },
            { file: "b.spec.ts", tests: [50, 0] },
          ]),
        ],
      }),
    ).toMatchObject({ balancingSavingMs: 150, duplicateTestCount: 0 });
  });

  test("shares the units of a shard between its workers", () => {
    expect(
      analyze({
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
    ).toMatchObject({ durationMs: 210, balancingSavingMs: 0 });
  });

  test("credits balancing with starting the longest files first", () => {
    const shards = [
      createBalancedShard(310, [
        { file: "d.spec.ts", tests: [300], startMs: 0 },
        { file: "e.spec.ts", tests: [300], startMs: 0 },
      ]),
      createBalancedShard(310, [
        { file: "a.spec.ts", tests: [100], startMs: 200 },
        { file: "b.spec.ts", tests: [100], startMs: 100 },
        { file: "c.spec.ts", tests: [100], startMs: 0 },
        // The longest, and the last one Playwright would have started.
        { file: "f.spec.ts", tests: [300], startMs: 0 },
      ]),
    ];
    expect(
      analyze({ framework: "playwright", shards }),
      // Two workers. Playwright gives d, e and f to the second shard: f waits
      // for one of the others.
    ).toMatchObject({ durationMs: 310, balancingSavingMs: 300 });
  });

  test("keeps whole a file whose tests ran one after the other", () => {
    expect(
      analyze({
        framework: "playwright",
        shards: [
          createShard(210, [
            // Parallel: both shards ran some.
            { file: "a.spec.ts", tests: [50], startMs: 0 },
            { file: "b.spec.ts", tests: [50, 50, 50, 50], startMs: 0 },
          ]),
          createShard(60, [
            { file: "a.spec.ts", tests: [50], from: 2, startMs: 0 },
          ]),
        ],
      }),
      // Were its tests spread over the shards, the run would take 110.
    ).toMatchObject({ durationMs: 210, balancingSavingMs: 0 });
  });

  test("moves single tests of every file when shards have one worker", () => {
    expect(
      analyze({
        framework: "playwright",
        shards: [
          createShard(410, [
            { file: "a.spec.ts", tests: [100, 100, 100, 100], startMs: 0 },
            { file: "b.spec.ts", tests: [10], startMs: 400 },
          ]),
          createShard(50, [
            // Both shards ran some: the suite is `fullyParallel`, a included.
            { file: "b.spec.ts", tests: [10, 10, 10], from: 2, startMs: 0 },
            { file: "c.spec.ts", tests: [10, 10], startMs: 30 },
          ]),
        ],
      }),
    ).toMatchObject({ durationMs: 410, balancingSavingMs: 180 });
  });

  test("orders files as Vitest does", async () => {
    const files = Array.from({ length: 11 }, (_, index) => ({
      file: `${index % 2 ? "src" : "lib"}/${index}.test.ts`,
      tests: [2 ** index],
    }));
    const shards = [files.slice(0, 4), files.slice(4, 8), files.slice(8)];
    const getDuration = (shard: typeof files) =>
      sum(shard.flatMap(({ tests }) => tests));
    const ownDurations = await Promise.all(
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
        const moduleIds = new Set(specs.map((spec) => spec.moduleId));
        return getDuration(
          files.filter(({ file }) => moduleIds.has(`/repo/${file}`)),
        );
      }),
    );

    expect(
      analyze({
        framework: "vitest",
        shards: shards.map((shard) =>
          createBalancedShard(getDuration(shard), shard),
        ),
      }),
    ).toMatchObject({
      balancingSavingMs:
        Math.max(...ownDurations) - Math.max(...shards.map(getDuration)),
    });
  });

  test("leaves setup projects on every shard", () => {
    const setup = { file: "auth.setup.ts", variant: "setup", tests: [30] };
    expect(
      analyze({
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
    ).toMatchObject({ balancingSavingMs: 50, duplicateTestCount: 0 });
  });

  test("flags a run where one shard fell back to the runner's sharding", () => {
    expect(
      analyze({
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
      balancingSavingMs: null,
      duplicateTestCount: 1,
      unrunTestCount: 0,
      shardSplits: null,
    });
  });

  test("doesn't estimate a run that was stopped", () => {
    const files = [{ file: "a.spec.ts", tests: [100] }];
    expect(
      analyze({
        framework: "playwright",
        shards: [
          createShard(100, files, { plannedTestCount: 3 }),
          createShard(10, [{ file: "b.spec.ts", tests: [10] }]),
        ],
      }),
    ).toMatchObject({
      durationMs: 100,
      balancingSavingMs: null,
      unrunTestCount: 2,
    });
  });

  test("estimates a run whose reports don't say what they planned", () => {
    const options = { plannedTestCount: null };
    expect(
      analyze({
        framework: "playwright",
        shards: [
          createShard(
            110,
            [
              { file: "a.spec.ts", tests: [60] },
              { file: "b.spec.ts", tests: [50] },
            ],
            options,
          ),
          createShard(10, [{ file: "c.spec.ts", tests: [10] }], options),
        ],
      }),
    ).toMatchObject({ balancingSavingMs: 50, unrunTestCount: null });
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
      analyze({
        framework,
        shards: Array.from({ length: total }, (_, index) =>
          createShard(durationMs, [{ file: `${index}.test.ts`, tests: [10] }]),
        ),
      }),
    ).toMatchObject({
      balancing: "off",
      durationMs,
      balancingSavingMs: null,
    });
  });

  test("keeps the saving within its column when durations make no sense", () => {
    const max = PG_INTEGER_MAX;
    expect(
      analyze({
        framework: "vitest",
        shards: [
          createShard(0, [
            { file: "a.test.ts", tests: [max] },
            { file: "b.test.ts", tests: [max] },
          ]),
          createShard(max, []),
        ],
      }),
    ).toMatchObject({ durationMs: max, balancingSavingMs: -max });
  });
});
