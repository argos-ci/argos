/**
 * What a build's comparisons would report with other diff settings.
 *
 * A rerun compares a concluded build's screenshots again with `diffConfig` and
 * keeps the outcome in `result`. Nothing is written to the build, its diffs or
 * its files: the masks it draws are thrown away.
 *
 * One row per build and settings, so asking again returns the stored answer
 * instead of comparing the images a second time.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.createTable("diff_reruns", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("buildId").notNullable();
    table.foreign("buildId").references("builds.id").onDelete("cascade");
    table.jsonb("diffConfig").notNullable();
    table.specificType("jobStatus", "job_status").defaultTo("pending");
    table.jsonb("result");
    table.unique(["buildId", "diffConfig"]);
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.dropTable("diff_reruns");
};
