import type { QueryBuilder } from "objection";

import { type Build, ScreenshotDiff } from "../models";

/**
 * Sort screenshot diffs for a build in a meaningful order.
 */
export function sortScreenshotDiffsForBuild(
  qb: QueryBuilder<ScreenshotDiff, ScreenshotDiff[]>,
) {
  return qb
    .orderByRaw(ScreenshotDiff.sortDiffByStatus)
    .orderBy("screenshot_diffs.group", "asc", "last")
    .orderBy("screenshot_diffs.score", "desc", "last")
    .orderBy("compareScreenshot.name", "asc")
    .orderBy("baseScreenshot.name", "asc")
    .orderBy("screenshot_diffs.id", "asc");
}

/**
 * Keep the diffs that require a review: changed, added and removed, except that
 * a subset build leaves snapshots out on purpose. Expects `compareScreenshot`
 * to be joined.
 *
 * Snapshots attached to a screenshot are kept, though the stats and the
 * conclusion of a build leave them out.
 */
export function whereScreenshotDiffNeedsReview<R>(
  qb: QueryBuilder<ScreenshotDiff, R>,
  build: Pick<Build, "subset">,
) {
  return qb.where((qb) => {
    qb.where((changedQuery) => {
      changedQuery
        .whereNotNull("screenshot_diffs.score")
        .where("screenshot_diffs.score", ">", 0)
        .where("screenshot_diffs.ignored", false);
    }).orWhere((addedQuery) => {
      addedQuery
        .whereNull("screenshot_diffs.baseScreenshotId")
        .whereNotNull("screenshot_diffs.compareScreenshotId")
        .where(
          "compareScreenshot.name",
          "!~",
          ScreenshotDiff.screenshotFailureRegexp.source,
        );
    });

    if (!build.subset) {
      qb.orWhereNull("screenshot_diffs.compareScreenshotId");
    }
  });
}
