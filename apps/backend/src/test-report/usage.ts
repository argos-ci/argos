import { invariant } from "@argos/util/invariant";
import type { TransactionOrKnex } from "objection";

import { knex, transaction } from "@/database";
import { Account } from "@/database/models";
import { chunk } from "@/util/chunk";

import { clampDurationMs, type TestCaseExecutionInput } from "./normalize";
import { getStatsDay } from "./partition";

const BATCH_SIZE = 1000;

/**
 * Whether an execution is a test result, the unit Test insights is priced on:
 * a test that ran, once per repeat, its retries included. Skipped tests ran
 * nothing, and a file's row repeats its tests.
 */
export function isTestResult(
  execution: Pick<TestCaseExecutionInput, "kind" | "outcome">,
): boolean {
  return execution.kind === "test" && execution.outcome !== "skipped";
}

/** The test results of a shard, added to its project's usage of the day. */
type TestResultUsage = {
  projectId: string;
  /** UTC day, as `YYYY-MM-DD`. */
  date: string;
  framework: string;
  testResultCount: number;
  testDurationMs: number;
};

/**
 * Add the test results of a shard to its project's day. Call it in the
 * transaction that marks the shard counted, so a retry adds nothing twice.
 */
export async function addTestResultUsage(
  trx: TransactionOrKnex,
  usage: TestResultUsage,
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
 * What the test results of an ingested shard took, from its executions. File
 * rows are told apart by their test case, looked up by id: joined, Postgres
 * reads the test cases of every project.
 */
async function getStoredTestDurationMs(shard: {
  id: string;
  createdAt: Date;
}): Promise<number> {
  const executions: { testCaseId: string; durationMs: number }[] = await knex(
    "test_case_executions",
  )
    .where({ testRunShardId: shard.id, createdAt: shard.createdAt })
    .whereNot("outcome", "skipped")
    .select("testCaseId", "durationMs");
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
  return clampDurationMs(
    executions
      .filter((execution) => !fileIds.has(execution.testCaseId))
      .reduce((total, execution) => total + execution.durationMs, 0),
  );
}

/**
 * Count the test results of the shards ingested before the ingest counted
 * them, which left their `testDurationMs` null. Returns how many it counted.
 * Run it once the code counting new shards is deployed: a shard is counted
 * once, so running it again is safe.
 */
export async function countUncountedTestResults(): Promise<number> {
  let counted = 0;
  let lastId = "0";
  for (;;) {
    const shards: {
      id: string;
      createdAt: Date;
      passedCount: number;
      failedCount: number;
      flakyCount: number;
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
        "shards.passedCount",
        "shards.failedCount",
        "shards.flakyCount",
        "runs.projectId",
        "runs.framework",
      );
    const last = shards.at(-1);
    if (!last) {
      return counted;
    }
    lastId = last.id;
    for (const shard of shards) {
      const testDurationMs = await getStoredTestDurationMs(shard);
      await transaction(async (trx) => {
        const claimed = await trx("test_run_shards")
          .where("id", shard.id)
          .whereNull("testDurationMs")
          .update({ testDurationMs });
        if (claimed === 0) {
          return;
        }
        await addTestResultUsage(trx, {
          projectId: shard.projectId,
          date: getStatsDay(shard.createdAt),
          framework: shard.framework,
          testResultCount:
            shard.passedCount + shard.failedCount + shard.flakyCount,
          testDurationMs,
        });
        counted++;
      });
    }
  }
}

type FrameworkTestResultUsage = {
  framework: string;
  testResultCount: number;
  testDurationMs: number;
};

type AccountTestResultUsage = Omit<FrameworkTestResultUsage, "framework"> & {
  account: Account;
  /** Most test results first. */
  frameworks: FrameworkTestResultUsage[];
};

/**
 * The test results each account ran over UTC days `from` to `to` (excluded),
 * most first. An account gets those of the projects it has now, deleted ones
 * included, as its screenshots are billed.
 */
export async function getAccountTestResultUsage(input: {
  from: string;
  to: string;
}): Promise<AccountTestResultUsage[]> {
  const rows: {
    accountId: string;
    framework: string;
    testResultCount: string;
    testDurationMs: string;
  }[] = await knex("test_result_daily_usage as usage")
    .join("projects", "projects.id", "usage.projectId")
    .where("usage.date", ">=", input.from)
    .where("usage.date", "<", input.to)
    .groupBy("projects.accountId", "usage.framework")
    .select(
      "projects.accountId",
      "usage.framework",
      knex.raw(`sum(usage."testResultCount") as "testResultCount"`),
      knex.raw(`sum(usage."testDurationMs") as "testDurationMs"`),
    );

  const byAccountId = new Map<string, FrameworkTestResultUsage[]>();
  for (const row of rows) {
    const frameworks = byAccountId.get(row.accountId) ?? [];
    frameworks.push({
      framework: row.framework,
      testResultCount: Number(row.testResultCount),
      testDurationMs: Number(row.testDurationMs),
    });
    byAccountId.set(row.accountId, frameworks);
  }
  const accounts = new Map(
    (await Account.query().findByIds(Array.from(byAccountId.keys()))).map(
      (account) => [account.id, account],
    ),
  );
  return Array.from(byAccountId, ([accountId, unsorted]) => {
    const account = accounts.get(accountId);
    invariant(account, "A project's account was not found");
    const frameworks = unsorted.toSorted(
      (a, b) => b.testResultCount - a.testResultCount,
    );
    const sum = (key: "testResultCount" | "testDurationMs") =>
      frameworks.reduce((total, framework) => total + framework[key], 0);
    return {
      account,
      testResultCount: sum("testResultCount"),
      testDurationMs: sum("testDurationMs"),
      frameworks,
    };
  }).toSorted(
    (a, b) =>
      b.testResultCount - a.testResultCount ||
      a.account.slug.localeCompare(b.account.slug),
  );
}
