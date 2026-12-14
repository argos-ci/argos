import type { AuthProjectSource } from "@/auth/payload";
import { TestRun, TestRunShard, type Project } from "@/database/models";
import { boom } from "@/util/error";

type TestRunInput = {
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
}): Promise<TestRun> {
  const { project, data } = input;
  const { parallel, ...fields } = data;
  const values = {
    ...fields,
    projectId: project.id,
    externalId: parallel?.nonce ?? null,
    shardTotal: parallel?.total ?? 1,
    status: "pending" as const,
  };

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
  return testRun;
}

/**
 * Add a shard to a run, waiting for its report.
 */
export async function createTestRunShard(input: {
  testRun: TestRun;
  index: number;
}): Promise<TestRunShard> {
  const { testRun, index } = input;
  const [shard] = await TestRunShard.query()
    .insert([{ testRunId: testRun.id, index, jobStatus: "pending" }])
    .onConflict(["testRunId", "index"])
    .ignore()
    .returning("*");
  if (!shard?.id) {
    throw boom(
      409,
      `Shard ${index} of the test run "${testRun.name}" already has a report.`,
    );
  }
  return shard;
}
