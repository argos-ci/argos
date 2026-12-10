import type { FlakinessCountStatus } from "@argos/schemas/automation-condition";
import { checkIsFlakyChange } from "@argos/util/flakiness";
import { invariant } from "@argos/util/invariant";
import { raw } from "objection";

import { ScreenshotDiff, type Build } from "@/database/models";
import { IMetricsPeriod } from "@/graphql/__generated__/resolver-types";
import {
  getChangeKey,
  getDiffsMetrics,
  getStartDateFromPeriod,
} from "@/metrics/test";

export type FlakinessCounts = Record<FlakinessCountStatus, number>;

/**
 * How many of a build's changed screenshots Argos considers flaky, and how
 * many it doesn't, over the 7 days the build page reads. They add up to the
 * `changed` of its stats.
 */
export async function countBuildFlakyChanges(
  build: Build,
): Promise<FlakinessCounts> {
  if (build.stats?.changed === 0) {
    return { flaky: 0, "not-flaky": 0 };
  }
  // Selected as `Build.computeStats` counts them.
  const changes = await ScreenshotDiff.query()
    .select("screenshot_diffs.testId", "screenshot_diffs.fingerprint")
    .leftJoinRelated("compareScreenshot")
    .whereNull("compareScreenshot.parentName")
    .where("screenshot_diffs.buildId", build.id)
    .whereIn(raw(ScreenshotDiff.selectDiffStatus), ["changed"]);
  const { metricsByTestId, occurrencesByChangeKey } = await getDiffsMetrics(
    changes,
    { from: getStartDateFromPeriod(IMetricsPeriod.Last_7Days) },
  );
  const flaky = changes.filter(({ testId, fingerprint }) => {
    if (!testId) {
      return false;
    }
    const metrics = metricsByTestId.get(testId);
    invariant(metrics, "Metrics should be loaded for every test");
    return checkIsFlakyChange({
      occurrences: fingerprint
        ? (occurrencesByChangeKey.get(getChangeKey(testId, fingerprint)) ?? 0)
        : 0,
      flakiness: metrics.flakiness,
    });
  }).length;
  return { flaky, "not-flaky": changes.length - flaky };
}
