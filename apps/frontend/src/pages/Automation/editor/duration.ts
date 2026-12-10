/** The units a delay or a review timeout is entered in, smallest first. */
export const DURATION_UNITS = ["minutes", "hours", "days"] as const;

type DurationUnit = (typeof DURATION_UNITS)[number];

type Duration = { amount: number; unit: DurationUnit };

const UNIT_MINUTES: Record<DurationUnit, number> = {
  minutes: 1,
  hours: 60,
  days: 24 * 60,
};

const UNIT_NAMES: Record<DurationUnit, { one: string; other: string }> = {
  minutes: { one: "minute", other: "minutes" },
  hours: { one: "hour", other: "hours" },
  days: { one: "day", other: "days" },
};

/** "day" or "days", as the amount asks. */
export function getUnitName(unit: DurationUnit, amount: number) {
  return UNIT_NAMES[unit][amount === 1 ? "one" : "other"];
}

export function toMinutes(duration: Duration) {
  return duration.amount * UNIT_MINUTES[duration.unit];
}

/** Minutes in the largest unit dividing them evenly: 120 is 2 hours. */
export function toDuration(minutes: number): Duration {
  const unit =
    DURATION_UNITS.findLast((unit) => minutes % UNIT_MINUTES[unit] === 0) ??
    "minutes";
  return { amount: minutes / UNIT_MINUTES[unit], unit };
}

/** "2 hours", or null while the minutes aren't a duration. */
export function formatWaitDuration(minutes: number) {
  if (!Number.isInteger(minutes) || minutes < 1) {
    return null;
  }
  const { amount, unit } = toDuration(minutes);
  return `${amount} ${getUnitName(unit, amount)}`;
}
