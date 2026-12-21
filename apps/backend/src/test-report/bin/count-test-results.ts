#!/usr/bin/env node
import logger from "@/logger";

import { countUncountedTestResults } from "../usage";

/**
 * Run by hand once the deploy that counts test results at ingest is over:
 * until then, workers of the earlier version ingest shards without counting
 * them. Running it again counts only those it missed.
 */
const counted = await countUncountedTestResults();
logger.info(`${counted} test report shards counted`);

// The database pool would hold the process open otherwise.
process.exit(0);
