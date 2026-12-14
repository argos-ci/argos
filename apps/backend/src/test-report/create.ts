import type { AuthProjectPayload } from "@/auth/payload";
import { TestRun, TestRunShard, type Project } from "@/database/models";
import { boom } from "@/util/error";

export type CreateTestReportInput = {
  name: string;
  framework: string;
  commit: string;
  branch: string;
  prNumber: number | null;
  prHeadCommit: string | null;
  ciProvider: string | null;
  runId: string | null;
  runAttempt: number | null;
  parallel: { nonce: string; index: number; total: number } | null;
  report: { specVersion: string; sha256: string; size: number };
};

/**
 * A tokenless bearer only takes naming an in-progress run of a public
 * repository, so it only adds shards to runs another tokenless bearer
 * created, as with builds.
 */
export function assertAuthCanWriteTestRun(
  auth: AuthProjectPayload,
  testRun: TestRun,
): void {
  if (
    auth.source === "github-actions-tokenless" &&
    testRun.authSource !== "github-actions-tokenless"
  ) {
    throw boom(
      403,
      "Tokenless authentication cannot add a report to a test run created with a project API key or a GitHub Actions OIDC token. Use the one that created it.",
    );
  }
}

/**
 * The run the shards sharing a nonce report to, created by the first one.
 * Inserted with a conflict target rather than behind a lookup: shards start
 * together.
 */
async function getOrCreateTestRun(input: {
  auth: AuthProjectPayload;
  project: Project;
  data: CreateTestReportInput;
}): Promise<TestRun> {
  const { auth, project, data } = input;
  const now = new Date().toISOString();
  const values = {
    createdAt: now,
    updatedAt: now,
    projectId: project.id,
    name: data.name,
    framework: data.framework,
    externalId: data.parallel?.nonce ?? null,
    shardTotal: data.parallel?.total ?? 1,
    commit: data.commit,
    branch: data.branch,
    prNumber: data.prNumber,
    prHeadCommit: data.prHeadCommit,
    ciProvider: data.ciProvider,
    runId: data.runId,
    runAttempt: data.runAttempt,
    authSource: auth.source,
    status: "pending" as const,
  };

  if (!data.parallel) {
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
      externalId: data.parallel.nonce,
    })
    .throwIfNotFound();

  assertAuthCanWriteTestRun(auth, testRun);
  if (testRun.commit !== data.commit) {
    throw boom(
      409,
      `The test run "${data.name}" with this parallel nonce ran on another commit. Use a nonce unique to each CI run.`,
    );
  }
  if (testRun.shardTotal !== data.parallel.total) {
    throw boom(
      409,
      `The test run "${data.name}" has ${testRun.shardTotal} shards, not ${data.parallel.total}. Send the same total from every shard.`,
    );
  }
  return testRun;
}

/**
 * Register the report of a shard: its run, created by the first shard, and a
 * shard waiting for its file.
 */
export async function createTestReport(input: {
  auth: AuthProjectPayload;
  project: Project;
  data: CreateTestReportInput;
}): Promise<{ testRun: TestRun; shard: TestRunShard }> {
  const testRun = await getOrCreateTestRun(input);
  const { data } = input;
  const index = data.parallel?.index ?? 1;
  const now = new Date().toISOString();
  const [shard] = await TestRunShard.query()
    .insert([
      {
        createdAt: now,
        updatedAt: now,
        testRunId: testRun.id,
        index,
        sha256: data.report.sha256,
        sizeBytes: data.report.size,
        specVersion: data.report.specVersion,
        jobStatus: "pending",
      },
    ])
    .onConflict(["testRunId", "index"])
    .ignore()
    .returning("*");
  if (!shard?.id) {
    throw boom(
      409,
      `Shard ${index} of the test run "${data.name}" already has a report.`,
    );
  }
  return { testRun, shard };
}
