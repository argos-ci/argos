/**
 * Diff settings, as `DiffConfig` from `@argos/schemas/diff`: a preset name
 * (a JSON string) or custom detectors (an object).
 *
 * - `projects.diffConfig`: the project's choice, `null` for the default.
 * - `screenshots.diffConfig`: what the SDK sent for the screenshot.
 * - `screenshot_diffs.diffConfig`: what the diff was computed with, `null`
 *   for the default, since a project's choice changes over time.
 *
 * Nullable columns without a default: adding them rewrites no row.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("projects", (table) => {
    table.jsonb("diffConfig");
  });
  await knex.schema.alterTable("screenshots", (table) => {
    table.jsonb("diffConfig");
  });
  await knex.schema.alterTable("screenshot_diffs", (table) => {
    table.jsonb("diffConfig");
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("screenshot_diffs", (table) => {
    table.dropColumn("diffConfig");
  });
  await knex.schema.alterTable("screenshots", (table) => {
    table.dropColumn("diffConfig");
  });
  await knex.schema.alterTable("projects", (table) => {
    table.dropColumn("diffConfig");
  });
};
