import type { AuthProjectSource } from "@/auth/payload";
import { TestRun, TestRunShard, type Project } from "@/database/models";
import { boom } from "@/util/error";

export type TestRunInput = {
  name: string;
  framework: string;
  commit: string;
  branch: string;
  prNumber: number | null;
  prHeadCommit: string | null;
  ciProvider: string | null;
  runId: string | null;
  runAttempt: number | null;
  authSource: AuthProjectSource;
  parallel: { nonce: string; total: number } | null;
};

/**
 * The run the shards sharing a nonce report to, created by the first one.
 * Inserted with a conflict target rather than behind a lookup: shards start
 * together.
 */
export async function getOrCreateTestRun(input: {
  project: Project;
  data: TestRunInput;
  /**
   * Set when the run is planned with durations. The insert pins it, so every
   * shard gets the first one's.
   */
  plannedAt?: string;
}): Promise<TestRun> {
  const { project, data, plannedAt } = input;
  const { parallel, ...fields } = data;
  const values = {
    ...fields,
    projectId: project.id,
    externalId: parallel?.nonce ?? null,
    shardTotal: parallel?.total ?? 1,
    status: "pending" as const,
    plannedAt: plannedAt ?? null,
  };

  // Without a nonce, a retried request makes a run of its own.
  if (!parallel) {
    return TestRun.query().insertAndFetch(values);
  }

  await TestRun.query()
    .insert([values])
    .onConflict(["projectId", "name", "externalId"])
    .ignore();
  const testRun = await TestRun.query()
    .findOne({
      projectId: project.id,
      name: data.name,
      externalId: parallel.nonce,
    })
    .throwIfNotFound();

  if (testRun.commit !== data.commit) {
    throw boom(
      409,
      `The test run "${data.name}" with this parallel nonce ran on another commit. Use a nonce unique to each CI run.`,
    );
  }
  if (testRun.shardTotal !== parallel.total) {
    throw boom(
      409,
      `The test run "${data.name}" has ${testRun.shardTotal} shards, not ${parallel.total}. Send the same total from every shard.`,
    );
  }
  if (plannedAt && !testRun.plannedAt) {
    // A shard that didn't ask for durations reported first.
    const [pinned] = await TestRun.query()
      .patch({ plannedAt })
      .where("id", testRun.id)
      .whereNull("plannedAt")
      .returning("*");
    return pinned ?? (await testRun.$query().throwIfNotFound());
  }
  return testRun;
}

/**
 * The shard of a run waiting for this report. A shard not finalized yet is
 * handed back, so a client retrying a create whose response it lost can still
 * upload: otherwise the run would wait for that shard forever.
 */
export async function getOrCreateTestRunShard(input: {
  testRun: TestRun;
  index: number;
  sha256: string;
}): Promise<TestRunShard> {
  const { testRun, index, sha256 } = input;
  const [inserted] = await TestRunShard.query()
    .insert([{ testRunId: testRun.id, index, sha256, jobStatus: "pending" }])
    .onConflict(["testRunId", "index"])
    .ignore()
    .returning("*");
  if (inserted?.id) {
    return inserted;
  }
  const [waiting] = await TestRunShard.query()
    .patch({ sha256 })
    .where({ testRunId: testRun.id, index })
    .whereNull("finalizedAt")
    .returning("*");
  if (!waiting) {
    throw boom(
      409,
      `Shard ${index} of the test run "${testRun.name}" already has a report. Send a parallel nonce unique to each CI run attempt.`,
    );
  }
  return waiting;
}
