// Knex runs the pending migrations in one transaction unless one opts out, and
// the foreign key the previous one adds would block writes to `test_runs` until
// this one ends.
export const config = { transaction: false };

/**
 * The commits that already ran planned from the 14 full days before the day of
 * their first run. Pin those, or a failed shard run again after the release
 * would plan other tests than the ones it has to run again.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.raw(`
    INSERT INTO test_duration_pins
      ("projectId", name, commit, kind, "testRunId", "testCaseIds", "durationsMs")
    SELECT
      first_runs."projectId",
      first_runs.name,
      first_runs.commit,
      kinds.kind,
      first_runs.id,
      durations."testCaseIds",
      durations."durationsMs"
    FROM (
      SELECT DISTINCT ON ("projectId", name, commit)
        id,
        "projectId",
        name,
        commit,
        ("createdAt" AT TIME ZONE 'UTC')::date AS day
      FROM test_runs
      ORDER BY "projectId", name, commit, "createdAt"
    ) first_runs
    CROSS JOIN (VALUES ('test'), ('file')) AS kinds (kind)
    CROSS JOIN LATERAL (
      SELECT
        coalesce(array_agg(means.id ORDER BY means.id), '{}') AS "testCaseIds",
        coalesce(array_agg(means."durationMs" ORDER BY means.id), '{}') AS "durationsMs"
      FROM (
        SELECT
          test_cases.id,
          round(sum(stats."durationSumMs") / sum(stats."durationCount"))::integer AS "durationMs"
        FROM test_cases
        JOIN test_case_daily_stats stats ON stats."testCaseId" = test_cases.id
        WHERE test_cases."projectId" = first_runs."projectId"
          AND test_cases.kind = kinds.kind
          AND stats.date >= first_runs.day - 14
          AND stats.date < first_runs.day
        GROUP BY test_cases.id
        HAVING sum(stats."durationCount") > 0
      ) means
    ) durations
  `);
};

/**
 * @returns { Promise<void> }
 */
export const down = async () => {};
