import {
  FREE_BALANCED_RUN_COUNT,
  MIN_BILLABLE_GAIN,
} from "@argos/schemas/test-minutes";
import { invariant } from "@argos/util/invariant";
import { sumBy } from "lodash-es";

import { knex, transaction } from "@/database";
import {
  TestRun,
  type TestRunBillingVerdict,
  type TestRunShard,
} from "@/database/models";

/**
 * Runs that started before are never counted, even analyzed again
 * (`bin/queue-test-run-analyses.ts`).
 *
 * Counting started before test minutes had a price: what charges them must leave
 * out those from before the offer was public.
 */
const COUNTING_START_DATE = new Date("2027-01-02T00:00:00.000Z");

/** The balanced runs of a suite its gain is measured on. */
const GAIN_RUN_COUNT = 30;

/**
 * Judge an analyzed run on its suite's last balanced runs, itself included:
 * those that started before it, so a run that started later and finished first
 * doesn't use up the free runs of this one.
 *
 * Retention deletes runs, so a suite that rarely runs can stay in its free ones.
 */
async function getBillingVerdict(
  testRun: TestRun,
): Promise<TestRunBillingVerdict> {
  if (testRun.balancing !== "on") {
    return "not_balanced";
  }
  const { rows } = await knex.raw<{
    rows: { runCount: number; medianGain: number | null }[];
  }>(
    `
    SELECT
      count(*)::int AS "runCount",
      -- Runs without an estimate are null, which the median leaves out.
      percentile_cont(0.5) WITHIN GROUP (
        ORDER BY "balancingSavingMs"
          / greatest("durationMs"::float8 + "balancingSavingMs", 1)
      ) AS "medianGain"
    FROM (
      SELECT "durationMs", "balancingSavingMs"
      FROM test_runs
      WHERE "projectId" = :projectId
        AND name = :suite
        AND balancing = 'on'
        AND ("createdAt", id) <= (:createdAt, :id)
      ORDER BY "createdAt" DESC, id DESC
      LIMIT ${GAIN_RUN_COUNT}
    ) runs
    `,
    {
      projectId: testRun.projectId,
      suite: testRun.name,
      createdAt: testRun.createdAt,
      id: testRun.id,
    },
  );
  const [suite] = rows;
  invariant(suite, "An aggregate query returned no row");
  if (suite.runCount <= FREE_BALANCED_RUN_COUNT) {
    return "first_runs";
  }
  return suite.medianGain !== null && suite.medianGain >= MIN_BILLABLE_GAIN
    ? "billable"
    : "low_gain";
}

/**
 * Decide whether an analyzed run is billable, and count its test time if it is.
 * Only the first call for a run does anything: a verdict stays, even once the
 * savings it was based on are refined. Resolves the verdict, null on a run from
 * before counting started.
 */
export async function countBillableTestRun(
  testRun: TestRun,
  shards: TestRunShard[],
): Promise<TestRunBillingVerdict | null> {
  if (
    new Date(testRun.createdAt) < COUNTING_START_DATE ||
    testRun.billingVerdict
  ) {
    return testRun.billingVerdict;
  }
  const billingVerdict = await getBillingVerdict(testRun);
  await transaction(async (trx) => {
    const claimed = await TestRun.query(trx)
      .findById(testRun.id)
      .whereNull("billingVerdict")
      .patch({ billingVerdict });
    if (claimed === 0 || billingVerdict !== "billable") {
      return;
    }
    await trx("billable_test_run_usage").insert({
      testRunId: testRun.id,
      projectId: testRun.projectId,
      suite: testRun.name,
      ranAt: testRun.createdAt,
      testDurationMs: sumBy(shards, ({ testDurationMs }) => {
        invariant(
          testDurationMs !== null,
          "A shard of a complete run has no test duration",
        );
        return testDurationMs;
      }),
    });
  });
  return billingVerdict;
}
