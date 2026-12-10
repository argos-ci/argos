import {
  AUTOMATION_SCHEDULE_DAYS,
  AUTOMATION_SCHEDULE_FREQUENCIES,
  getNextAutomationScheduleTime,
  type AutomationSchedule,
} from "@argos/schemas/automation-schedule";
import { formatDate } from "@argos/util/date-format";

export const FREQUENCY_LABELS: Record<
  (typeof AUTOMATION_SCHEDULE_FREQUENCIES)[number],
  string
> = {
  daily: "Every day",
  weekdays: "Every weekday",
  weekly: "Every week",
};

export const DAY_LABELS: Record<
  (typeof AUTOMATION_SCHEDULE_DAYS)[number],
  string
> = {
  monday: "Monday",
  tuesday: "Tuesday",
  wednesday: "Wednesday",
  thursday: "Thursday",
  friday: "Friday",
  saturday: "Saturday",
  sunday: "Sunday",
};

/** Every time a schedule can run at: on the hour and half hour. */
export const SCHEDULE_TIMES = Array.from({ length: 48 }, (_, index) => {
  const hours = String(Math.floor(index / 2)).padStart(2, "0");
  return `${hours}:${index % 2 === 0 ? "00" : "30"}`;
});

/** "09:00" as people read it: "9:00 AM". */
export function formatScheduleTime(time: string) {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return formatDate(new Date(Date.UTC(2000, 0, 1, hours, minutes)), "time", {
    timeZone: "UTC",
  });
}

/** "Mondays at 9:00 AM", in the schedule's time zone, short enough for a node. */
export function describeSchedule(schedule: AutomationSchedule) {
  const when = {
    daily: "Daily",
    weekdays: "Weekdays",
    weekly: `${DAY_LABELS[schedule.day]}s`,
  }[schedule.frequency];
  return `${when} at ${formatScheduleTime(schedule.time)}`;
}

let timeZoneLabels: Record<string, string> | null = null;

/** Every time zone a schedule can be set in, the viewer's among them. */
export function getTimeZoneLabels(): Record<string, string> {
  if (!timeZoneLabels) {
    const zones = new Set(Intl.supportedValuesOf("timeZone"));
    zones.add("UTC");
    zones.add(Intl.DateTimeFormat().resolvedOptions().timeZone);
    timeZoneLabels = Object.fromEntries(
      [...zones].sort().map((zone) => [zone, zone.replaceAll("_", " ")]),
    );
  }
  return timeZoneLabels;
}

/** Weekly on Monday at 9:00 in the viewer's time zone, as a new trigger starts. */
export function createSchedule(): AutomationSchedule {
  return {
    frequency: "weekly",
    day: "monday",
    time: "09:00",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

/** When a schedule runs next, in its time zone: "Mon, Dec 14, 9:00 AM GMT+1". */
export function formatNextScheduleTime(schedule: AutomationSchedule) {
  return formatDate(
    getNextAutomationScheduleTime(schedule, new Date()),
    "weekdayTimeZone",
    { timeZone: schedule.timeZone },
  );
}
