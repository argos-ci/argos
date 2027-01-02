import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import {
  Project,
  type Account,
  type TestCaseKind,
  type TestRun,
  type TestRunShard,
} from "@/database/models";
import { endTrialToUnlockUsage } from "@/stripe";
import { redisCache } from "@/util/redis";

import {
  checkIsTrialOutOfTestMinutes,
  getTestBalancingLimit,
  getTestBalancingLimitMessage,
  type TestBalancingLimit,
} from "./limit";
import { getStatsDay } from "./partition";

/** The days of history a plan reads, on top of the current one. */
const PLANNING_DAYS = 14;

type PinnedTestRun = Pick<TestRun, "id" | "projectId" | "name" | "commit">;

type PinKey = Pick<TestRun, "projectId" | "name" | "commit"> & {
  kind: TestCaseKind;
};

type Pin = { limitedBy: TestBalancingLimit | null };

async function findPin(key: PinKey): Promise<Pin | null> {
  const pin = await knex("test_duration_pins")
    .where(key)
    .first<Pin | undefined>("limitedBy");
  return pin ?? null;
}

/** Save that a suite gets no durations on a commit, its account being limited. */
async function insertLimitPin(
  key: PinKey,
  testRunId: string,
  limitedBy: TestBalancingLimit,
): Promise<void> {
  await knex("test_duration_pins")
    .insert({ ...key, testRunId, testCaseIds: [], durationsMs: [], limitedBy })
    .onConflict(["projectId", "name", "commit", "kind"])
    .ignore();
}

/**
 * Save what a suite plans from on a commit: the mean of the executions that
 * passed on their first attempt, up to the last report ingested. Test cases
 * belong to the project, not to a suite: a suite gets the others' too, and
 * looks up its own.
 */
async function insertDurationsPin(
  key: PinKey,
  testRunId: string,
): Promise<void> {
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
      ...key,
      testRunId,
      from: getStatsDay(addDays(new Date(), -PLANNING_DAYS)),
    },
  );
}

async function getPinnedDurations(
  key: PinKey,
): Promise<Record<string, number>> {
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
    key,
  );
  return Object.fromEntries(rows.map((row) => [row.key, row.durationMs]));
}

/**
 * The limit that applies to the tests of a new commit. As for screenshots, a
 * trial that used its included test minutes ends here when it has a payment
 * method, which makes the next ones billable and opens a billing period.
 */
async function applyTestBalancingLimit(
  account: Account,
): Promise<TestBalancingLimit | null> {
  const limitedBy = await getTestBalancingLimit(account);
  if (limitedBy || !(await checkIsTrialOutOfTestMinutes(account))) {
    return limitedBy;
  }
  return (await endTrialToUnlockUsage(account, "test_minutes"))
    ? null
    : "included_test_minutes";
}

/**
 * What the shards of a suite plan from on a commit, decided by the first
 * request: durations, or the limit that stops Argos from balancing.
 */
async function pinTestDurations(
  testRun: PinnedTestRun,
  kind: TestCaseKind,
): Promise<TestDurationsAnswer> {
  const key = {
    projectId: testRun.projectId,
    name: testRun.name,
    commit: testRun.commit,
    kind,
  };
  let pin = await findPin(key);
  if (!pin) {
    const { account } = await Project.query()
      .findById(testRun.projectId)
      .withGraphFetched("account")
      .throwIfNotFound();
    const limitedBy = await applyTestBalancingLimit(account);
    await (limitedBy
      ? insertLimitPin(key, testRun.id, limitedBy)
      : insertDurationsPin(key, testRun.id));
    // Read back, since an earlier request may have saved another.
    pin = await findPin(key);
    invariant(pin, "The durations of a test run were not pinned");
  }
  return pin.limitedBy
    ? {
        durations: null,
        message: getTestBalancingLimitMessage(pin.limitedBy),
      }
    : { durations: await getPinnedDurations(key) };
}

type TestDurationsAnswer =
  | { durations: Record<string, number> }
  | { durations: null; message: string };

// The shards of a run ask at once: one of them pins, the others wait for it.
const answersStore = redisCache.createStore({
  fetch: async (testRun: PinnedTestRun, kind: TestCaseKind) =>
    JSON.stringify(await pinTestDurations(testRun, kind)),
  getCacheKey: (testRun, kind) => [
    "test-durations-answer",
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
 * What Argos answers a shard asking for durations, as JSON: the expected
 * `durations` in milliseconds of each test or file of the run's project, keyed
 * like test cases (`getTestCaseKey`), or `null` with a `message` when its
 * account has reached a limit.
 *
 * The same for every run of the suite on the commit, a limit reached or reset
 * in between included: each shard plans alone, so two getting different answers
 * would skip tests. A job run again sends a new nonce, so it makes a new run,
 * and has to get the tests it ran. Left as JSON: it holds a key per test,
 * megabytes for a large suite, and every shard reads it.
 */
export function getTestDurationsAnswerJson(input: {
  testRun: PinnedTestRun;
  kind: TestCaseKind;
}): Promise<string> {
  return answersStore.get(input.testRun, input.kind);
}

/**
 * What each file and test of a run takes in the other runs of the project, by
 * the key of its test case: the mean a plan reads, without the run's own times,
 * which are what it is compared with. Those that ran in no other are left out.
 */
export async function getUsualDurations(
  shards: Pick<TestRunShard, "id" | "createdAt">[],
): Promise<Map<string, number>> {
  const dates = shards
    .map((shard) => new Date(shard.createdAt))
    .toSorted((a, b) => a.getTime() - b.getTime());
  const first = dates.at(0);
  const last = dates.at(-1);
  invariant(first && last, "A run to compare has no shards");
  // What `ingest.ts` adds to the stats of the day.
  const measured = `FILTER (WHERE outcome = 'passed' AND attempts = 1)`;
  const { rows } = await knex.raw<{
    rows: { key: string; durationMs: number }[];
  }>(
    `
    SELECT
      test_cases.key,
      ((usual."sumMs" - own."sumMs") / (usual.count - own.count))::float8
        AS "durationMs"
    FROM (
      SELECT
        "testCaseId",
        coalesce(sum("durationMs") ${measured}, 0) AS "sumMs",
        count(*) ${measured} AS count
      FROM test_case_executions
      WHERE "testRunShardId" = ANY (:shardIds::bigint[])
        AND "createdAt" BETWEEN :first AND :last
      GROUP BY "testCaseId"
    ) own
    CROSS JOIN LATERAL (
      SELECT sum("durationSumMs") AS "sumMs", sum("durationCount") AS count
      FROM test_case_daily_stats
      WHERE "testCaseId" = own."testCaseId" AND date BETWEEN :from AND :to
    ) usual
    -- OFFSET 0, to look test cases up by id: joined, Postgres reads those of
    -- every project.
    CROSS JOIN LATERAL (
      SELECT key FROM test_cases WHERE id = own."testCaseId" OFFSET 0
    ) test_cases
    WHERE usual.count > own.count
    `,
    {
      shardIds: shards.map((shard) => shard.id),
      first: first.toISOString(),
      last: last.toISOString(),
      from: getStatsDay(addDays(first, -PLANNING_DAYS)),
      to: getStatsDay(last),
    },
  );
  return new Map(rows.map((row) => [row.key, row.durationMs]));
}
