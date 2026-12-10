/**
 * The addresses outside a team that a project's automations may email, and
 * whether each confirmed it wants those emails. An address gets nothing but
 * the confirmation email until it confirms.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.createTable("automation_email_subscriptions", (table) => {
    table.bigIncrements("id").primary();
    table.dateTime("createdAt").notNullable();
    table.dateTime("updatedAt").notNullable();
    table.bigInteger("projectId").unsigned().notNullable();
    table.foreign("projectId").references("projects.id").onDelete("cascade");
    table.string("email").notNullable();
    // Encrypted deterministically, so it can be looked up from a link.
    table.text("secret").notNullable().unique();
    // The job sending the confirmation email.
    table.specificType("jobStatus", "job_status").notNullable();
    table.dateTime("subscribedAt");
    table.dateTime("unsubscribedAt");

    // Leads with `projectId`, which also serves the per-project lookups and
    // the cascade from a deleted project.
    table.unique(["projectId", "email"]);
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.dropTable("automation_email_subscriptions");
};
