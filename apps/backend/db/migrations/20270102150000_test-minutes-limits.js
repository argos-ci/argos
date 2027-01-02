/**
 * What test minutes are metered against, and who loses balancing once they run
 * out (`src/test-report/limit.ts`).
 *
 * A subscription without a price for test minutes is never charged for them,
 * nor limited.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const up = async (knex) => {
  await knex.schema.alterTable("plans", (table) => {
    table.integer("includedTestMinutes");
  });
  await knex.raw(`
    UPDATE plans
    SET "includedTestMinutes" =
      CASE name WHEN 'free' THEN 5000 ELSE 10000 END
      * CASE "interval" WHEN 'year' THEN 12 ELSE 1 END
    WHERE name IN ('free', 'pro')
  `);
  await knex.schema.alterTable("subscriptions", (table) => {
    table.integer("includedTestMinutes");
    table.float("additionalTestMinutePrice");
  });
  await knex.schema.alterTable("billable_test_run_usage", (table) => {
    table.dateTime("countedAt").notNullable().defaultTo(knex.fn.now());
  });
  // Every build of a charged account adds its minutes up, from the index alone.
  await knex.raw(`
    DROP INDEX billable_test_run_usage_projectid_ranat_index;
    CREATE INDEX billable_test_run_usage_projectid_ranat_index
      ON billable_test_run_usage ("projectId", "ranAt")
      INCLUDE ("testDurationMs", "countedAt");
  `);
  await knex.schema.alterTable("test_duration_pins", (table) => {
    table.enum("limitedBy", ["spend_limit", "included_test_minutes"]);
  });
  await knex.schema.alterTable("accounts", (table) => {
    table.enum("lastTestMinutesAlertLevel", ["warning", "reached"]);
    table.dateTime("lastTestMinutesAlertAt");
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export const down = async (knex) => {
  await knex.schema.alterTable("accounts", (table) => {
    table.dropColumn("lastTestMinutesAlertLevel");
    table.dropColumn("lastTestMinutesAlertAt");
  });
  await knex.schema.alterTable("test_duration_pins", (table) => {
    table.dropColumn("limitedBy");
  });
  // Dropping the column drops the index that includes it.
  await knex.schema.alterTable("billable_test_run_usage", (table) => {
    table.dropColumn("countedAt");
    table.index(["projectId", "ranAt"]);
  });
  await knex.schema.alterTable("subscriptions", (table) => {
    table.dropColumn("includedTestMinutes");
    table.dropColumn("additionalTestMinutePrice");
  });
  await knex.schema.alterTable("plans", (table) => {
    table.dropColumn("includedTestMinutes");
  });
};
