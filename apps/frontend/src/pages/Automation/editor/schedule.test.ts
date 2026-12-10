import { describe, expect, it } from "vitest";

import { describeSchedule, formatScheduleTime } from "./schedule";

describe("formatScheduleTime", () => {
  it.each([
    ["00:00", "12:00 AM"],
    ["09:30", "9:30 AM"],
    ["12:00", "12:00 PM"],
    ["23:30", "11:30 PM"],
  ])("%s reads %s", (time, expected) => {
    expect(formatScheduleTime(time)).toBe(expected);
  });
});

describe("describeSchedule", () => {
  it.each([
    [
      { frequency: "daily" as const, day: "monday" as const },
      "Daily at 9:00 AM",
    ],
    [
      { frequency: "weekdays" as const, day: "monday" as const },
      "Weekdays at 9:00 AM",
    ],
    [
      { frequency: "weekly" as const, day: "friday" as const },
      "Fridays at 9:00 AM",
    ],
  ])("%o", (schedule, expected) => {
    expect(
      describeSchedule({
        ...schedule,
        time: "09:00",
        timeZone: "America/New_York",
      }),
    ).toBe(expected);
  });
});
