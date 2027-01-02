import { invariant } from "@argos/util/invariant";
import { sumBy, uniq } from "lodash-es";
import type { TransactionOrKnex } from "objection";

import { knex, transaction } from "@/database";
import { Account, Project } from "@/database/models";
import { chunk } from "@/util/chunk";

import { BALANCED_RUN_SQL } from "./analysis";
import { getBillableTestMinutesByAccountId } from "./billable-minutes";
import { clampDurationMs, type TestCaseExecutionInput } from "./normalize";
import { getStatsDay } from "./partition";

const BATCH_SIZE = 1000;

type TestResultTotals = { testResultCount: number; testDurationMs: number };

type CountedExecution = Pick<
  TestCaseExecutionInput,
  "kind" | "outcome" | "durationMs"
>;

/**
 * The test results among executions, the unit Test insights is priced on: a
 * test that ran, once per repeat, its retries included. Skipped tests ran
 * nothing, and a file's row repeats its tests.
 */
export function getTestResultTotals(
  executions: CountedExecution[],
): TestResultTotals {
  const testResults = executions.filter(
    (execution) => execution.kind === "test" && execution.outcome !== "skipped",
  );
  return {
    testResultCount: testResults.length,
    testDurationMs: clampDurationMs(sumBy(testResults, "durationMs")),
  };
}

/**
 * Add the test results of a shard to its project's day. Call it in the
 * transaction that marks the shard counted, so a retry adds nothing twice.
 */
export async function addTestResultUsage(
  trx: TransactionOrKnex,
  usage: TestResultTotals & {
    projectId: string;
    /** UTC day, as `YYYY-MM-DD`. */
    date: string;
    framework: string;
  },
): Promise<void> {
  if (usage.testResultCount === 0) {
    return;
  }
  await trx("test_result_daily_usage")
    .insert(usage)
    .onConflict(["projectId", "date", "framework"])
    .merge({
      testResultCount: trx.raw(
        `test_result_daily_usage."testResultCount" + excluded."testResultCount"`,
      ),
      testDurationMs: trx.raw(
        `test_result_daily_usage."testDurationMs" + excluded."testDurationMs"`,
      ),
    });
}

/**
 * The test results of an ingested shard, from its executions. Their kind is
 * read from their test cases by id: joined, Postgres reads the test cases of
 * every project.
 */
async function getStoredTestResultTotals(shard: {
  id: string;
  createdAt: Date;
}): Promise<TestResultTotals> {
  const executions: (Omit<CountedExecution, "kind"> & {
    testCaseId: string;
  })[] = await knex("test_case_executions")
    .where({ testRunShardId: shard.id, createdAt: shard.createdAt })
    .select("testCaseId", "outcome", "durationMs");
  const fileIds = new Set<string>();
  const testCaseIds = Array.from(
    new Set(executions.map((execution) => execution.testCaseId)),
  );
  for (const batch of chunk(testCaseIds, BATCH_SIZE)) {
    const ids: string[] = await knex("test_cases")
      .whereIn("id", batch)
      .where("kind", "file")
      .pluck("id");
    for (const id of ids) {
      fileIds.add(id);
    }
  }
  return getTestResultTotals(
    executions.map((execution): CountedExecution => ({
      ...execution,
      kind: fileIds.has(execution.testCaseId) ? "file" : "test",
    })),
  );
}

/**
 * Count the test results of the shards ingested before the ingest counted
 * them, which left their `testDurationMs` null. A shard is counted once.
 */
export async function countUncountedTestResults(): Promise<number> {
  let counted = 0;
  let lastId = "0";
  for (;;) {
    const shards: {
      id: string;
      createdAt: Date;
      projectId: string;
      framework: string;
    }[] = await knex("test_run_shards as shards")
      .join("test_runs as runs", "runs.id", "shards.testRunId")
      .whereNotNull("shards.ingestedAt")
      .whereNull("shards.testDurationMs")
      .where("shards.id", ">", lastId)
      .orderBy("shards.id")
      .limit(BATCH_SIZE)
      .select(
        "shards.id",
        "shards.createdAt",
        "runs.projectId",
        "runs.framework",
      );
    const last = shards.at(-1);
    if (!last) {
      return counted;
    }
    lastId = last.id;
    for (const shard of shards) {
      const totals = await getStoredTestResultTotals(shard);
      await transaction(async (trx) => {
        const claimed = await trx("test_run_shards")
          .where("id", shard.id)
          .whereNull("testDurationMs")
          .update({ testDurationMs: totals.testDurationMs });
        if (claimed === 0) {
          return;
        }
        await addTestResultUsage(trx, {
          projectId: shard.projectId,
          date: getStatsDay(shard.createdAt),
          framework: shard.framework,
          ...totals,
        });
        counted++;
      });
    }
  }
}

type AccountTestResultUsage = TestResultTotals & {
  account: Account;
  /** Billable test minutes, the ones of free suites left out. */
  billableTestMinutes: number;
  /** Most test results first. */
  frameworks: (TestResultTotals & { framework: string })[];
  /** Most test results first, deleted ones left out. */
  projects: {
    project: Project;
    /** Whether some run of the days asked balanced its shards. */
    balanced: boolean;
  }[];
};

/** The totals of the rows sharing a key, most test results first. */
function groupTotals<T extends TestResultTotals>(
  rows: T[],
  getKey: (row: T) => string,
): { key: string; rows: T[]; totals: TestResultTotals }[] {
  return Array.from(Map.groupBy(rows, getKey), ([key, rows]) => ({
    key,
    rows,
    totals: {
      testResultCount: sumBy(rows, "testResultCount"),
      testDurationMs: sumBy(rows, "testDurationMs"),
    },
  })).toSorted((a, b) => b.totals.testResultCount - a.totals.testResultCount);
}

/**
 * The test results each account ran over the UTC days from `from` to `to`
 * (excluded), most first. An account gets those of the projects it has now,
 * deleted ones included, as its screenshots are billed.
 */
export async function getAccountTestResultUsage(input: {
  from: Date;
  to: Date;
}): Promise<AccountTestResultUsage[]> {
  const rows: (TestResultTotals & {
    accountId: string;
    projectId: string;
    framework: string;
  })[] = await knex("test_result_daily_usage as usage")
    .join("projects", "projects.id", "usage.projectId")
    .where("usage.date", ">=", getStatsDay(input.from))
    .where("usage.date", "<", getStatsDay(input.to))
    .groupBy("projects.accountId", "usage.projectId", "usage.framework")
    .select(
      "projects.accountId",
      "usage.projectId",
      "usage.framework",
      knex.raw(`sum(usage."testResultCount")::float8 as "testResultCount"`),
      knex.raw(`sum(usage."testDurationMs")::float8 as "testDurationMs"`),
    );

  const accountIds = uniq(rows.map((row) => row.accountId));
  const [accounts, projects, balancedProjectIds, billableTestMinutes] =
    await Promise.all([
      Account.query().findByIds(accountIds),
      Project.queryNotDeleted().findByIds(
        uniq(rows.map((row) => row.projectId)),
      ),
      knex("test_runs")
        .distinct("projectId")
        .whereRaw(BALANCED_RUN_SQL)
        .where("createdAt", ">=", input.from.toISOString())
        .where("createdAt", "<", input.to.toISOString())
        .pluck<string[]>("projectId"),
      getBillableTestMinutesByAccountId({ ...input, accountIds }),
    ]);
  const accountsById = new Map(accounts.map((item) => [item.id, item]));
  const projectsById = new Map(projects.map((item) => [item.id, item]));
  const balancedProjectIdSet = new Set(balancedProjectIds);

  return groupTotals(rows, (row) => row.accountId)
    .map(({ key, rows, totals }) => {
      const account = accountsById.get(key);
      invariant(account, "A project's account was not found");
      return {
        account,
        ...totals,
        billableTestMinutes: billableTestMinutes.get(key) ?? 0,
        frameworks: groupTotals(rows, (row) => row.framework).map(
          ({ key, totals }) => ({ framework: key, ...totals }),
        ),
        projects: groupTotals(rows, (row) => row.projectId).flatMap(
          ({ key }) => {
            const project = projectsById.get(key);
            return project
              ? [{ project, balanced: balancedProjectIdSet.has(key) }]
              : [];
          },
        ),
      };
    })
    .toSorted(
      (a, b) =>
        b.testResultCount - a.testResultCount ||
        a.account.slug.localeCompare(b.account.slug),
    );
}
