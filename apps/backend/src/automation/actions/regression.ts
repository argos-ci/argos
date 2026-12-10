import { getRegressionReason } from "@/test-resolution/describe";

import type { AutomationEventPayloads } from "../types/events";

/** What a chat message says about a regression, as text each one escapes. */
export async function getRegressionSummary(
  payload: AutomationEventPayloads["test.regressed"],
) {
  return {
    testName: payload.test.name,
    testUrl: await payload.test.getUrl(),
    reason: getRegressionReason({
      resolution: payload.testResolution,
      changeRate: payload.changeRate,
    }),
  };
}
