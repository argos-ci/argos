import { z } from "zod";

export const AUTOMATION_SCHEDULE_FREQUENCIES = [
  "daily",
  "weekdays",
  "weekly",
] as const;

export const AUTOMATION_SCHEDULE_DAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

type AutomationScheduleDay = (typeof AUTOMATION_SCHEDULE_DAYS)[number];

/** An IANA name: `Intl` also takes offsets ("+02:00"), which aren't zones. */
function checkIsTimeZone(value: string) {
  if (/^[+-]/.test(value)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const AutomationScheduleSchema = z
  .object({
    frequency: z.enum(AUTOMATION_SCHEDULE_FREQUENCIES),
    day: z.enum(AUTOMATION_SCHEDULE_DAYS).meta({
      description:
        "The day a weekly schedule runs on. The other frequencies keep it unused.",
    }),
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[03]0$/, {
        error: "Choose a time on the hour or half hour",
      })
      .meta({
        description: "When it runs, as HH:MM, on the hour or half hour.",
      }),
    timeZone: z
      .string()
      .refine(checkIsTimeZone, { error: "Choose a time zone" })
      .meta({
        description: "The IANA time zone of `time`, such as Europe/Paris.",
      }),
  })
  .meta({ description: "When a Schedule trigger runs its rule." });

export type AutomationSchedule = z.infer<typeof AutomationScheduleSchema>;

/** As `Date.getUTCDay` numbers them. */
const DAY_NUMBERS: Record<AutomationScheduleDay, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

/**
 * A time computation formats a few instants per candidate day: keep one each.
 * Keyed in lower case: `Intl` takes any casing of a name, and each formatter
 * holds about 30 KB of native memory, so a key per casing would let anyone
 * saving a rule grow the cache without bound.
 */
const wallClockFormatters = new Map<string, Intl.DateTimeFormat>();

function getWallClock(date: Date, timeZone: string): WallClock {
  const key = timeZone.toLowerCase();
  let formatter = wallClockFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    });
    wallClockFormatters.set(key, formatter);
  }
  const parts = formatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

/** How far the time zone's clock is ahead of UTC at an instant, in ms. */
function getOffset(time: number, timeZone: string) {
  const clock = getWallClock(new Date(time), timeZone);
  const asUtc = Date.UTC(
    clock.year,
    clock.month - 1,
    clock.day,
    clock.hour,
    clock.minute,
  );
  return asUtc - Math.floor(time / 60_000) * 60_000;
}

/**
 * The instant the time zone's clock reads a time. Corrected once, for the
 * offset at the instant found: a time a daylight saving change skips reads an
 * hour later, a repeated one the second time.
 */
function getInstant(clock: WallClock, timeZone: string): Date {
  const asUtc = Date.UTC(
    clock.year,
    clock.month - 1,
    clock.day,
    clock.hour,
    clock.minute,
  );
  const guess = asUtc - getOffset(asUtc, timeZone);
  return new Date(asUtc - getOffset(guess, timeZone));
}

function checkRunsOn(schedule: AutomationSchedule, weekday: number) {
  switch (schedule.frequency) {
    case "daily":
      return true;
    case "weekdays":
      return weekday >= 1 && weekday <= 5;
    case "weekly":
      return weekday === DAY_NUMBERS[schedule.day];
  }
}

/** The days a schedule runs, from the day of `from` on, one way. */
function* getRunTimes(
  schedule: AutomationSchedule,
  from: Date,
  direction: 1 | -1,
) {
  const today = getWallClock(from, schedule.timeZone);
  const [hour = 0, minute = 0] = schedule.time.split(":").map(Number);
  // A weekly schedule runs on the same weekday a week later.
  for (let index = 0; index <= 7; index++) {
    const date = new Date(
      Date.UTC(today.year, today.month - 1, today.day + direction * index),
    );
    if (checkRunsOn(schedule, date.getUTCDay())) {
      yield getInstant(
        {
          year: date.getUTCFullYear(),
          month: date.getUTCMonth() + 1,
          day: date.getUTCDate(),
          hour,
          minute,
        },
        schedule.timeZone,
      );
    }
  }
}

/** When a schedule next runs, strictly after `after`. */
export function getNextAutomationScheduleTime(
  schedule: AutomationSchedule,
  after: Date,
): Date {
  for (const time of getRunTimes(schedule, after, 1)) {
    if (time > after) {
      return time;
    }
  }
  throw new Error("An automation schedule doesn't run within a week");
}

/** When a schedule last ran, strictly before `before`. */
export function getPreviousAutomationScheduleTime(
  schedule: AutomationSchedule,
  before: Date,
): Date {
  for (const time of getRunTimes(schedule, before, -1)) {
    if (time < before) {
      return time;
    }
  }
  throw new Error("An automation schedule didn't run within a week");
}
