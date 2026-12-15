import { knex } from "@/database";
import type { TestCaseKind } from "@/database/models";
import { redisCache } from "@/util/redis";

/** The days of history a plan reads, the last one the day before it. */
const PLANNING_DAYS = 14;

/** The UTC day of a date, as `YYYY-MM-DD`, how daily stats are dated. */
function getDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The mean duration of the executions that passed on their first attempt, by
 * test case key, over the full days before `day`. Test cases belong to the
 * project, not to a suite: a suite gets the others' too, and looks up its own.
 */
async function readTestDurations(input: {
  projectId: string;
  day: string;
  kind: TestCaseKind;
}): Promise<Record<string, number>> {
  const from = getDay(
    new Date(Date.parse(input.day) - PLANNING_DAYS * 86_400_000),
  );
  const rows = await knex("test_cases")
    .join(
      "test_case_daily_stats",
      "test_case_daily_stats.testCaseId",
      "test_cases.id",
    )
    .where("test_cases.projectId", input.projectId)
    .where("test_cases.kind", input.kind)
    .where("test_case_daily_stats.date", ">=", from)
    .where("test_case_daily_stats.date", "<", input.day)
    .groupBy("test_cases.id")
    .havingRaw(`sum("durationCount") > 0`)
    .select<{ key: string; durationMs: number }[]>(
      "test_cases.key",
      knex.raw(
        `round(sum("durationSumMs") / sum("durationCount"))::integer AS "durationMs"`,
      ),
    );
  return Object.fromEntries(rows.map((row) => [row.key, row.durationMs]));
}

// Every shard of a run asks at once, and the runs of a project planned on the
// same day read the same days.
const durationsStore = redisCache.createStore({
  fetch: async (projectId: string, day: string, kind: TestCaseKind) =>
    JSON.stringify(await readTestDurations({ projectId, day, kind })),
  getCacheKey: (projectId, day, kind) => [
    "test-durations",
    projectId,
    day,
    kind,
  ],
  maxAge: 3_600_000,
  timeout: 20_000,
  serialize: (json) => json,
  deserialize: (json) => json,
});

/**
 * The expected duration in milliseconds of each test or file of a project,
 * for a run planned at `plannedAt`, as a JSON object keyed like test cases
 * (`getTestCaseKey`). Left as JSON: it holds a key per test, megabytes for a
 * large suite, and every shard of a run reads it.
 */
export function getTestDurationsJson(input: {
  projectId: string;
  plannedAt: Date;
  kind: TestCaseKind;
}): Promise<string> {
  return durationsStore.get(
    input.projectId,
    getDay(input.plannedAt),
    input.kind,
  );
}
