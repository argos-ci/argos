import { knex, transaction } from "@/database";
import { TestCase, TestRun } from "@/database/models";

import { deleteReports } from "./storage";

/**
 * Delete test runs with their shards and their executions, which no foreign
 * key cascades to.
 */
export async function deleteTestRunRows(ids: string[]): Promise<void> {
  await transaction(async (trx) => {
    await trx("test_case_executions")
      .whereIn(
        "testRunShardId",
        trx("test_run_shards").select("id").whereIn("testRunId", ids),
      )
      .delete();
    await TestRun.query(trx).whereIn("id", ids).delete();
  });
}

/** Delete test runs of a project with their reports. */
export async function deleteTestRuns(
  projectId: string,
  ids: string[],
): Promise<void> {
  const shards: { id: string; sha256: string }[] = await knex("test_run_shards")
    .whereIn("testRunId", ids)
    .select("id", "sha256");
  await deleteReports({ projectId, shards });
  await deleteTestRunRows(ids);
}

/** Delete test cases, with their executions and daily stats. */
export async function deleteTestCases(ids: string[]): Promise<void> {
  await TestCase.query().whereIn("id", ids).delete();
}
