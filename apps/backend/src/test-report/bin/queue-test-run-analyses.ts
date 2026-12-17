#!/usr/bin/env node
import { TestRun } from "@/database/models";
import logger from "@/logger";

import { testRunAnalysisJob } from "../analysis-job";

/**
 * Analyze every complete test run again, from its stored reports. Run it by
 * hand once a change to `analysis.ts` is deployed: the test insights page
 * otherwise mixes runs analyzed before and after it for 30 days.
 */
const testRuns = await TestRun.query()
  .select("id")
  .where({ status: "complete" })
  // The page's most recent days are right first.
  .orderBy("id", "desc");
await testRunAnalysisJob.push(...testRuns.map((testRun) => testRun.id));
logger.info(`${testRuns.length} test runs queued for analysis`);

// The database pool would hold the process open otherwise.
process.exit(0);
