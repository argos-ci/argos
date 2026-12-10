/**
 * A run can wait at a Delay or a Wait for review step: `waitUntil` is when it
 * goes on at the latest, null once it goes on. A cancelled wait keeps its step
 * and records why it ended: the run stops there for good.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("automation_runs", (table) => {
    table.string("waitStepId", 64);
    table.dateTime("waitUntil");
    table.enum("cancelReason", [
      "replaced",
      "ruleDeactivated",
      "stepRemoved",
      "sourceGone",
    ]);
  });
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("automation_runs", (table) => {
    table.dropColumn("waitStepId");
    table.dropColumn("waitUntil");
    table.dropColumn("cancelReason");
  });
};
