/** The counts a summary lists, in order. */
export const ACTIVITY_SUMMARY_COUNTS = [
  "builds",
  "approvedBuilds",
  "rejectedBuilds",
  "regressedTests",
] as const;

export type ActivitySummaryCount = (typeof ACTIVITY_SUMMARY_COUNTS)[number];

/**
 * What a Schedule run sends: the project's activity between the schedule's
 * previous time and this one.
 */
export type ActivitySummary = {
  from: string;
  to: string;
  /** The schedule's time zone, which the period is told in. */
  timeZone: string;
} & Record<ActivitySummaryCount, number>;
