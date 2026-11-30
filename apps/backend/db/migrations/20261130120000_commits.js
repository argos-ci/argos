/**
 * The title and author of the commits builds run on, as the CLI sent them or
 * the repository's provider tells them.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.createTable("commits", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("projectId").unsigned().notNullable();
    table.foreign("projectId").references("projects.id").onDelete("cascade");
    table.string("sha", 40).notNullable();
    table.string("title", 255);
    table.string("authorName", 255);
    table.enum("source", ["cli", "github", "gitlab"]).notNullable();
    table.unique(["projectId", "sha"]);
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.dropTable("commits");
};
