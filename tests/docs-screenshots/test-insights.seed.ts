import { createHash } from "node:crypto";

import { knex } from "../../apps/backend/src/database";
import { TestRun, TestRunShard } from "../../apps/backend/src/database/models";
import { createProject } from "../../apps/backend/src/database/seeds";
import { CtrfReportSchema } from "../../apps/backend/src/test-report/ctrf";
import { ingestTestReport } from "../../apps/backend/src/test-report/ingest";
import { getTestCaseKey } from "../../apps/backend/src/test-report/normalize";
import { invariant } from "../../packages/util/src/invariant";
import { connectRepository } from "./acme";
import { seedTeam } from "./builds.seed";
import {
  simulateRuns,
  type SimulatedRun,
  type SimulatedShard,
} from "./test-insights.runs";

export type TestInsightsSeed = Awaited<ReturnType<typeof seedTestInsights>>;

/**
 * A month of Acme's storefront in CI: Playwright, which balances its shards
 * for two weeks now, and Vitest, which doesn't yet. Each shard's report goes
 * through the ingest, as a real one would.
 */
export async function seedTestInsights() {
  const { ada, acme } = await seedTeam();
  const storefront = await createProject({
    accountId: acme.account.id,
    name: "storefront",
    private: true,
  });
  await connectRepository(storefront);
  for (const run of simulateRuns(Date.now())) {
    await insertRun(storefront.id, run);
  }
  const discountCode = await knex("test_cases")
    .where({
      projectId: storefront.id,
      key: getTestCaseKey({
        variant: "chromium",
        file: "tests/checkout.spec.ts",
        titlePath: ["Checkout", "applies a discount code"],
      }),
    })
    .first<{ id: string } | undefined>("id");
  invariant(discountCode, "The discount code test didn't run");
  return { ada: ada.user, discountCodeTestId: discountCode.id };
}

async function insertRun(projectId: string, run: SimulatedRun) {
  const createdAt = new Date(run.createdAtMs).toISOString();
  const testRun = await TestRun.query().insertAndFetch({
    createdAt,
    updatedAt: createdAt,
    projectId,
    name: run.suite,
    framework: run.framework,
    externalId: `${run.runId}-${run.suite}`,
    shardTotal: run.shards.length,
    commit: run.commit,
    branch: run.branch,
    prNumber: run.prNumber,
    ciProvider: "github-actions",
    runId: run.runId,
    runAttempt: 1,
    authSource: "github-actions-oidc",
    status: "pending",
    balancing: run.balanced ? "on" : "off",
  });
  for (const shard of run.shards) {
    const row = await TestRunShard.query().insertAndFetch({
      // Dates the executions of the report.
      createdAt,
      updatedAt: createdAt,
      testRunId: testRun.id,
      index: shard.index,
      sha256: createHash("sha256")
        .update(`${testRun.id}/${shard.index}`)
        .digest("hex"),
      jobStatus: "complete",
    });
    await ingestTestReport(
      await row.$fetchGraph("testRun"),
      toReport(run, shard),
    );
  }
  // What the analysis of the reports gives, simulated with them.
  await testRun.$query().patch({
    durationMs: run.durationMs,
    balancingSavingMs: run.balancingSavingMs,
    shardSplits: run.shardSplits,
    duplicateTestCount: 0,
    unrunTestCount: 0,
  });
}

function toReport(run: SimulatedRun, shard: SimulatedShard) {
  return CtrfReportSchema.parse({
    reportFormat: "CTRF",
    specVersion: "0.3.0",
    results: {
      tool: {
        name: run.framework,
        version: run.framework === "playwright" ? "1.65.0" : "4.1.0",
      },
      summary: {
        start: run.createdAtMs,
        stop: run.createdAtMs + shard.durationMs,
      },
      tests: shard.tests.map((test) => ({
        name: test.name,
        status: test.status,
        duration: test.durationMs,
        suite: test.suite,
        filePath: test.file,
        ...(test.failedAttemptsMs.length > 0
          ? {
              retries: test.failedAttemptsMs.length,
              retryAttempts: test.failedAttemptsMs.map((duration) => ({
                status: "failed",
                duration,
              })),
            }
          : {}),
        ...(test.variant
          ? { extra: { argos: { variant: test.variant } } }
          : {}),
      })),
      extra: {
        argos: { balanced: run.balanced, plannedTests: shard.tests.length },
      },
    },
  });
}
