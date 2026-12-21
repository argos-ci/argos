#!/usr/bin/env node
import logger from "@/logger";

import { countUncountedTestResults } from "../usage";

/** Run once by hand after the deploy that counts test results at ingest. */
const counted = await countUncountedTestResults();
logger.info(`${counted} test report shards counted`);

// The database pool would hold the process open otherwise.
process.exit(0);
