// Knex runs the pending migrations in one transaction unless one opts out, and
// the locks of the previous ones would be held while this one reads.
export const config = { transaction: false };

/**
 * Keep one execution per file and run, as ingesting a report now does. Shards
 * that split the tests of a file each stored one, so the stats counted several
 * short runs of the file instead of one.
 *
 * The stats are corrected by a difference, not computed again: reports are
 * ingested meanwhile.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.raw(`
    WITH parts AS MATERIALIZED (
      SELECT *
      FROM (
        SELECT
          executions.*,
          shards."testRunId",
          row_number() OVER (
            PARTITION BY shards."testRunId", executions."testCaseId"
            ORDER BY executions."createdAt", executions."testRunShardId"
          ) AS position,
          count(*) OVER (
            PARTITION BY shards."testRunId", executions."testCaseId"
          ) AS "partCount"
        FROM test_runs runs
        JOIN test_run_shards shards ON shards."testRunId" = runs.id
        JOIN test_case_executions executions
          ON executions."testRunShardId" = shards.id
        JOIN test_cases ON test_cases.id = executions."testCaseId"
        WHERE runs."shardTotal" > 1 AND test_cases.kind = 'file'
      ) files
      WHERE "partCount" > 1
    ), wholes AS MATERIALIZED (
      SELECT
        "testCaseId",
        min("testRunShardId") FILTER (WHERE position = 1) AS "testRunShardId",
        min("createdAt") FILTER (WHERE position = 1) AS "createdAt",
        (CASE
          WHEN bool_or(outcome = 'failed') THEN 'failed'
          WHEN bool_or(outcome = 'flaky') THEN 'flaky'
          WHEN bool_or(outcome = 'passed') THEN 'passed'
          ELSE 'skipped'
        END)::test_case_outcome AS outcome,
        least(sum("durationMs"), 2147483647)::integer AS "durationMs"
      FROM parts
      GROUP BY "testRunId", "testCaseId"
    ), removed AS (
      DELETE FROM test_case_executions executions
      USING parts
      WHERE parts.position > 1
        AND executions."testRunShardId" = parts."testRunShardId"
        AND executions."testCaseId" = parts."testCaseId"
        AND executions."repeatIndex" = parts."repeatIndex"
        AND executions."createdAt" = parts."createdAt"
    ), merged AS (
      UPDATE test_case_executions executions
      SET outcome = wholes.outcome, "durationMs" = wholes."durationMs"
      FROM wholes
      WHERE executions."testRunShardId" = wholes."testRunShardId"
        AND executions."testCaseId" = wholes."testCaseId"
        AND executions."createdAt" = wholes."createdAt"
    ), changes AS (
      SELECT
        "testCaseId",
        ("createdAt" AT TIME ZONE 'UTC')::date AS date,
        coalesce(sum(sign) FILTER (WHERE outcome = 'passed'), 0) AS passed,
        coalesce(sum(sign) FILTER (WHERE outcome = 'failed'), 0) AS failed,
        coalesce(sum(sign) FILTER (WHERE outcome = 'flaky'), 0) AS flaky,
        coalesce(sum(sign) FILTER (WHERE outcome = 'skipped'), 0) AS skipped,
        coalesce(sum(sign * "durationMs") FILTER (WHERE outcome = 'passed'), 0)
          AS "durationSumMs",
        coalesce(max(sign * "durationMs") FILTER (WHERE outcome = 'passed'), 0)
          AS "durationMaxMs"
      FROM (
        SELECT "testCaseId", "createdAt", outcome, "durationMs"::bigint, -1 AS sign
        FROM parts
        UNION ALL
        SELECT "testCaseId", "createdAt", outcome, "durationMs"::bigint, 1
        FROM wholes
      ) signed
      GROUP BY 1, 2
    )
    UPDATE test_case_daily_stats stats
    SET
      passed = stats.passed + changes.passed,
      failed = stats.failed + changes.failed,
      flaky = stats.flaky + changes.flaky,
      skipped = stats.skipped + changes.skipped,
      "durationSumMs" = stats."durationSumMs" + changes."durationSumMs",
      -- A file has a single attempt: one that passed tells how long it takes.
      "durationCount" = stats."durationCount" + changes.passed,
      "durationMaxMs" = greatest(stats."durationMaxMs", changes."durationMaxMs")
    FROM changes
    WHERE stats."testCaseId" = changes."testCaseId" AND stats.date = changes.date
  `);
};

/**
 * @returns { Promise<void> }
 */
export const down = async () => {};
