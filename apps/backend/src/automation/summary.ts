import { addDays } from "@argos/util/date";

import {
  AuditTrail,
  Build,
  BuildReview,
  type Project,
} from "@/database/models";

import { ACTIVITY_SUMMARY_COUNTS, type ActivitySummary } from "./types/summary";

/**
 * How far before the period a reviewed build can be from. Builds are reviewed
 * within days of their creation, and the bound keeps the review count to the
 * project's recent builds instead of its whole history.
 */
const REVIEWED_BUILD_MAX_AGE_DAYS = 30;

/** The project's activity in a period, as a Schedule run sends it. */
export async function getActivitySummary(input: {
  project: Project;
  from: Date;
  to: Date;
  timeZone: string;
}): Promise<ActivitySummary> {
  const { project, timeZone } = input;
  const from = input.from.toISOString();
  const to = input.to.toISOString();
  const reviewedBuildsFrom = addDays(
    input.from,
    -REVIEWED_BUILD_MAX_AGE_DAYS,
  ).toISOString();
  const [builds, reviews, regressions] = await Promise.all([
    Build.query()
      .where("projectId", project.id)
      .where("createdAt", ">=", from)
      .where("createdAt", "<", to)
      .resultSize(),
    BuildReview.query()
      .select("state")
      .countDistinct("buildId as count")
      .whereIn("state", ["approved", "rejected"])
      // Argos approves some builds itself: nobody reviewed those.
      .where("automatic", false)
      .where("createdAt", ">=", from)
      .where("createdAt", "<", to)
      .whereIn(
        "buildId",
        Build.query()
          .select("id")
          .where("projectId", project.id)
          .where("createdAt", ">=", reviewedBuildsFrom),
      )
      .groupBy("state")
      .castTo<{ state: "approved" | "rejected"; count: string }[]>(),
    AuditTrail.query()
      .countDistinct("testId as count")
      .where("accountId", project.accountId)
      .where("projectId", project.id)
      .where("action", "test.regressed")
      .where("date", ">=", from)
      .where("date", "<", to)
      .first()
      .castTo<{ count: string } | undefined>(),
  ]);
  const countOf = (state: "approved" | "rejected") =>
    Number(reviews.find((review) => review.state === state)?.count ?? 0);
  return {
    from,
    to,
    timeZone,
    builds,
    approvedBuilds: countOf("approved"),
    rejectedBuilds: countOf("rejected"),
    regressedTests: Number(regressions?.count ?? 0),
  };
}

/**
 * Nothing happened in the period: a Schedule run sends nothing. A count added
 * later is missing from the summaries recorded before it.
 */
export function checkIsActivitySummaryEmpty(summary: ActivitySummary) {
  return ACTIVITY_SUMMARY_COUNTS.every((count) => !summary[count]);
}
