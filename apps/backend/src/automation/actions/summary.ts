import { formatDate } from "@argos/util/date-format";

import type { ScheduleAutomationMessage } from "../types/events";
import {
  ACTIVITY_SUMMARY_COUNTS,
  type ActivitySummary,
  type ActivitySummaryCount,
} from "../types/summary";

/** The period a test of a Schedule rule summarizes, up to now. */
export const TEST_SUMMARY_DAYS = 7;

/** Above a test message: a test uses the build of a recent event, not a real one. */
export const TEST_DISCLAIMER =
  "This is a test. It uses a recent build of your project and ignores the rule's conditions.";

/** In place of the build disclaimer: a test of a Schedule rule has no build. */
export const SUMMARY_TEST_DISCLAIMER = `This is a test. It summarizes the last ${TEST_SUMMARY_DAYS} days of your project.`;

export const SUMMARY_TITLE = "Activity summary";

/** What a chat message of a Schedule run is built from. */
export type SummaryMessageArgs = ScheduleAutomationMessage["payload"] & {
  isTestMessage: boolean;
};

const COUNT_LABELS: Record<ActivitySummaryCount, string> = {
  builds: "Builds",
  approvedBuilds: "Approved",
  rejectedBuilds: "Rejected",
  regressedTests: "Visual tests regressed",
};

/** The counts a summary lists, in order. */
export function getSummaryCounts(summary: ActivitySummary) {
  return ACTIVITY_SUMMARY_COUNTS.map((count) => ({
    label: COUNT_LABELS[count],
    value: summary[count],
  }));
}

/** When the period starts, in the schedule's time zone. */
export function getSummaryPeriod(summary: ActivitySummary) {
  const since = formatDate(new Date(summary.from), "weekdayTimeZone", {
    timeZone: summary.timeZone,
  });
  return `Since ${since}`;
}
