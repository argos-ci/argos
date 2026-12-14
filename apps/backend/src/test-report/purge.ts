import { knex } from "@/database";
import { TestCase, TestRun } from "@/database/models";

import { deleteReports } from "./storage";

/**
 * Delete test runs of a project with their reports. A run takes its shards and
 * their executions with it.
 */
export async function deleteTestRuns(
  projectId: string,
  ids: string[],
): Promise<void> {
  const shardIds: string[] = await knex("test_run_shards")
    .whereIn("testRunId", ids)
    .pluck("id");
  await deleteReports({ projectId, shardIds });
  await TestRun.query().whereIn("id", ids).delete();
}

/** Delete test cases, with their executions and daily stats. */
export async function deleteTestCases(ids: string[]): Promise<void> {
  await TestCase.query().whereIn("id", ids).delete();
}
