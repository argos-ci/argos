#!/usr/bin/env node
import logger from "@/logger";

import { countUncountedTestResults } from "../usage";

/**
 * Count the test results of the shards ingested before the ingest counted
 * them. Run it by hand once that is deployed, from the start of the Test
 * insights beta: the shards an older ingest stores meanwhile are counted too.
 */
const counted = await countUncountedTestResults();
logger.info(`${counted} test report shards counted`);

// The database pool would hold the process open otherwise.
process.exit(0);
