/**
 * How the tests of a run split between its shards, with balancing and without:
 * `[{ balancedMs, unbalancedMs }]`, a shard each. Null until the run is analyzed
 * again (`test-report/bin/queue-test-run-analyses`).
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.schema.alterTable("test_runs", (table) => {
    table.jsonb("shardSplits");
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.schema.alterTable("test_runs", (table) => {
    table.dropColumn("shardSplits");
  });
};
