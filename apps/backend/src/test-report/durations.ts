import { knex } from "@/database";
import type { TestCaseKind, TestRun } from "@/database/models";
import { redisCache } from "@/util/redis";

import { getStatsDay } from "./partition";

/** The days of history a plan reads, the last one the day before it. */
const PLANNING_DAYS = 14;

/**
 * The mean duration of the executions that passed on their first attempt, by
 * test case key, over the full days before `day`. Test cases belong to the
 * project, not to a suite: a suite gets the others' too, and looks up its own.
 */
async function readTestDurations(input: {
  projectId: string;
  day: string;
  kind: TestCaseKind;
}): Promise<Record<string, number>> {
  const from = getStatsDay(
    new Date(Date.parse(input.day) - PLANNING_DAYS * 86_400_000),
  );
  const rows = await knex("test_cases")
    .join(
      "test_case_daily_stats",
      "test_case_daily_stats.testCaseId",
      "test_cases.id",
    )
    .where("test_cases.projectId", input.projectId)
    .where("test_cases.kind", input.kind)
    .where("test_case_daily_stats.date", ">=", from)
    .where("test_case_daily_stats.date", "<", input.day)
    .groupBy("test_cases.id")
    .havingRaw(`sum("durationCount") > 0`)
    .select<{ key: string; durationMs: number }[]>(
      "test_cases.key",
      knex.raw(
        `round(sum("durationSumMs") / sum("durationCount"))::integer AS "durationMs"`,
      ),
    );
  return Object.fromEntries(rows.map((row) => [row.key, row.durationMs]));
}

// Every shard of a run asks at once, and the runs of a project created on the
// same day read the same days.
const durationsStore = redisCache.createStore({
  fetch: async (projectId: string, day: string, kind: TestCaseKind) =>
    JSON.stringify(await readTestDurations({ projectId, day, kind })),
  getCacheKey: (projectId, day, kind) => [
    "test-durations",
    projectId,
    day,
    kind,
  ],
  maxAge: 3_600_000,
  timeout: 20_000,
  serialize: (json) => json,
  deserialize: (json) => json,
});

/**
 * The expected duration in milliseconds of each test or file of a run's
 * project, as a JSON object keyed like test cases (`getTestCaseKey`). Read
 * from the days before the run was created: its shards create it together and
 * ask at different times, and those days no longer change, so each one gets
 * the same durations. Left as JSON: it holds a key per test, megabytes for a
 * large suite, and every shard reads it.
 */
export function getTestRunDurationsJson(input: {
  testRun: Pick<TestRun, "projectId" | "createdAt">;
  kind: TestCaseKind;
}): Promise<string> {
  const { testRun, kind } = input;
  return durationsStore.get(
    testRun.projectId,
    getStatsDay(new Date(testRun.createdAt)),
    kind,
  );
}
