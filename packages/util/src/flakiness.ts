/**
 * Flakiness from which a test counts as flaky. Shared so the gauge of the app
 * and the monthly report count the same tests.
 */
export const FLAKY_THRESHOLD = 0.35;

export function checkIsFlakyTest(flakiness: number): boolean {
  return flakiness >= FLAKY_THRESHOLD;
}

/**
 * Whether Argos considers a change flaky: the same change seen more than once
 * over the last 7 days, or a test flaky over them. Shared so the build page and
 * automations call the same changes flaky.
 */
export function checkIsFlakyChange(input: {
  /** Times the change was seen over the last 7 days. */
  occurrences: number;
  /** The test's flakiness over the last 7 days. */
  flakiness: number;
}): boolean {
  return input.occurrences > 1 || checkIsFlakyTest(input.flakiness);
}
