/**
 * A rule is paused (`active` false) or deleted (`deletedAt`). Before pausing
 * existed, the editor's Delete deactivated a rule: those rules are deleted.
 *
 * An address outside the team gets one confirmation email a day across Argos:
 * `confirmationSentAt` says when it got this one.
 *
 * @param {import('knex').Knex} knex
 */
export const up = async (knex) => {
  await knex.schema.alterTable("automation_rules", (table) => {
    table.dateTime("deletedAt");
  });
  await knex.raw(
    `UPDATE automation_rules SET "deletedAt" = "updatedAt" WHERE active = false`,
  );
  await knex.raw(
    `ALTER TABLE automation_rules ADD CONSTRAINT automation_rules_deleted_inactive_check CHECK ("deletedAt" IS NULL OR active = false)`,
  );
  await knex.schema.alterTable("automation_email_subscriptions", (table) => {
    table.dateTime("confirmationSentAt");
    table.index("email");
  });
  await knex.raw(
    `UPDATE automation_email_subscriptions SET "confirmationSentAt" = "updatedAt" WHERE "jobStatus" = 'complete'`,
  );
};

/**
 * @param {import('knex').Knex} knex
 */
export const down = async (knex) => {
  await knex.schema.alterTable("automation_email_subscriptions", (table) => {
    table.dropIndex("email");
    table.dropColumn("confirmationSentAt");
  });
  await knex.raw(
    `ALTER TABLE automation_rules DROP CONSTRAINT automation_rules_deleted_inactive_check`,
  );
  await knex.schema.alterTable("automation_rules", (table) => {
    table.dropColumn("deletedAt");
  });
};
