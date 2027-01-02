import { TestRun, TestRunShard } from "@/database/models";
import { createJob } from "@/job-core";

import { analyzeTestRun, type AnalyzedShard } from "./analysis";
import { countBillableTestRun } from "./billing";
import { getUsualDurations } from "./durations";
import { normalizeTestReport } from "./normalize";
import { readReport } from "./storage";
import { applyTestMinutesUsage } from "./usage-update";

/**
 * Analyze a complete run. Pushed by `testReportJob`, twice when two shards
 * finish together: running again writes the same values, but for a saving that
 * other runs of the day refine.
 *
 * It reads the reports rather than the rows made from them: only they tell when
 * each test started. A run from before a change here can be analyzed again
 * (`bin/queue-test-run-analyses.ts`).
 */
export const testRunAnalysisJob = createJob<string>(
  "testRunAnalysis",
  {
    perform: async (testRunId) => {
      const testRun = await TestRun.query().findById(testRunId);
      // Deleted since, by retention or with its project.
      if (!testRun) {
        return;
      }
      const shards = await TestRunShard.query()
        .where("testRunId", testRun.id)
        .orderBy("index");
      const analyzedShards: AnalyzedShard[] = [];
      // One at a time, without what the analysis doesn't read: a report takes
      // far more memory than what is kept of it.
      for (const shard of shards) {
        const report = await readReport({
          projectId: testRun.projectId,
          shardId: shard.id,
          sha256: shard.sha256,
        });
        const { durationMs, balanced, plannedTestCount, executions } =
          normalizeTestReport(report);
        analyzedShards.push({
          durationMs,
          balanced,
          plannedTestCount,
          executions: executions.map(
            ({ titlePath: _titlePath, attempts: _attempts, ...execution }) =>
              execution,
          ),
        });
      }
      await testRun.$query().patch(
        analyzeTestRun({
          framework: testRun.framework,
          shards: analyzedShards,
          usualDurations: await getUsualDurations(shards),
        }),
      );
      const billingVerdict = await countBillableTestRun(testRun, shards);
      // Again on a retry, which finds the run counted: what follows may be what
      // failed.
      if (billingVerdict === "billable") {
        await applyTestMinutesUsage(testRun.projectId);
      }
    },
  },
  { timeout: 5 * 60 * 1000 },
);
