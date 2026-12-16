import { addDays } from "@argos/util/date";

import { knex } from "@/database";
import type { TestCaseKind, TestRun } from "@/database/models";
import { redisCache } from "@/util/redis";

import { getStatsDay } from "./partition";

/** The days of history a plan reads, on top of the current one. */
const PLANNING_DAYS = 14;

type PinnedTestRun = Pick<TestRun, "id" | "projectId" | "name" | "commit">;

/**
 * The durations a suite plans from on a commit, saved by the first request for
 * them: the mean of the executions that passed on their first attempt, up to
 * the last report ingested. Test cases belong to the project, not to a suite: a
 * suite gets the others' too, and looks up its own.
 */
async function pinTestDurations(
  testRun: PinnedTestRun,
  kind: TestCaseKind,
): Promise<Record<string, number>> {
  const pin = {
    projectId: testRun.projectId,
    name: testRun.name,
    commit: testRun.commit,
    kind,
  };
  // Lateral, to read the stats of this project only: joined, Postgres scans
  // those of every project from about 1,000 tests.
  await knex.raw(
    `
    INSERT INTO test_duration_pins
      ("projectId", name, commit, kind, "testRunId", "testCaseIds", "durationsMs")
    SELECT
      :projectId,
      :name,
      :commit,
      :kind,
      :testRunId,
      coalesce(array_agg(test_cases.id ORDER BY test_cases.id), '{}'),
      coalesce(array_agg(means."durationMs" ORDER BY test_cases.id), '{}')
    FROM test_cases
    CROSS JOIN LATERAL (
      SELECT round(sum("durationSumMs") / sum("durationCount"))::integer AS "durationMs"
      FROM test_case_daily_stats
      WHERE "testCaseId" = test_cases.id AND date >= :from
      HAVING sum("durationCount") > 0
    ) means
    WHERE test_cases."projectId" = :projectId AND test_cases.kind = :kind
    ON CONFLICT ("projectId", name, commit, kind) DO NOTHING
    `,
    {
      ...pin,
      testRunId: testRun.id,
      from: getStatsDay(addDays(new Date(), -PLANNING_DAYS)),
    },
  );
  // Read back, since an earlier request may have saved others.
  const { rows } = await knex.raw<{
    rows: { key: string; durationMs: number }[];
  }>(
    `
    SELECT test_cases.key, pinned."durationMs"
    FROM test_duration_pins pins
    CROSS JOIN LATERAL unnest(pins."testCaseIds", pins."durationsMs")
      AS pinned ("testCaseId", "durationMs")
    JOIN test_cases ON test_cases.id = pinned."testCaseId"
    WHERE pins."projectId" = :projectId
      AND pins.name = :name
      AND pins.commit = :commit
      AND pins.kind = :kind
    `,
    pin,
  );
  return Object.fromEntries(rows.map((row) => [row.key, row.durationMs]));
}

// The shards of a run ask at once: one of them pins, the others wait for it.
const durationsStore = redisCache.createStore({
  fetch: async (testRun: PinnedTestRun, kind: TestCaseKind) =>
    JSON.stringify(await pinTestDurations(testRun, kind)),
  getCacheKey: (testRun, kind) => [
    "test-durations",
    testRun.projectId,
    testRun.name,
    testRun.commit,
    kind,
  ],
  maxAge: 600_000,
  timeout: 20_000,
  serialize: (json) => json,
  deserialize: (json) => json,
});

/**
 * The expected duration in milliseconds of each test or file of a run's
 * project, as a JSON object keyed like test cases (`getTestCaseKey`).
 *
 * The same for every run of the suite on the commit: each shard plans alone, so
 * two reading different durations would skip tests. A job run again sends a new
 * nonce, so it makes a new run, and has to get the tests it ran. Left as JSON:
 * it holds a key per test, megabytes for a large suite, and every shard reads
 * it.
 */
export function getTestRunDurationsJson(input: {
  testRun: PinnedTestRun;
  kind: TestCaseKind;
}): Promise<string> {
  return durationsStore.get(input.testRun, input.kind);
}
