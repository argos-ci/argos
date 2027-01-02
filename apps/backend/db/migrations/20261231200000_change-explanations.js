/**
 * Why changes of a build happened, written by an agent (or a person) for the
 * reviewer. One explanation covers one or more diffs of the build.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.schema.createTable("change_explanations", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("buildId").notNullable().index();
    table.foreign("buildId").references("builds.id").onDelete("cascade");
    table.bigInteger("userId").notNullable();
    table.foreign("userId").references("users.id");
    table.string("agent");
    table.enum("verdict", ["expected", "unexpected", "unsure"]).notNullable();
    table.text("reason").notNullable();
  });

  await knex.schema.createTable("change_explanation_diffs", (table) => {
    table.bigInteger("changeExplanationId").notNullable();
    table
      .foreign("changeExplanationId")
      .references("change_explanations.id")
      .onDelete("cascade");
    table.bigInteger("screenshotDiffId").notNullable().index();
    table
      .foreign("screenshotDiffId")
      .references("screenshot_diffs.id")
      .onDelete("cascade");
    table.primary(["changeExplanationId", "screenshotDiffId"]);
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.schema.dropTable("change_explanation_diffs");
  await knex.schema.dropTable("change_explanations");
};
