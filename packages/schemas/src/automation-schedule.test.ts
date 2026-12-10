import { describe, expect, it } from "vitest";

import {
  AutomationScheduleSchema,
  getNextAutomationScheduleTime,
  getPreviousAutomationScheduleTime,
  type AutomationSchedule,
} from "./automation-schedule.js";

function schedule(overrides: Partial<AutomationSchedule>): AutomationSchedule {
  return {
    frequency: "daily",
    day: "monday",
    time: "09:00",
    timeZone: "Europe/Paris",
    ...overrides,
  };
}

describe("getNextAutomationScheduleTime", () => {
  it.each([
    // 2026-12-10 is a Thursday. Paris is UTC+1 in winter.
    [
      "later today",
      schedule({}),
      "2026-12-10T06:00:00Z",
      "2026-12-10T08:00:00Z",
    ],
    [
      "tomorrow once today's ran",
      schedule({}),
      "2026-12-10T08:00:00Z",
      "2026-12-11T08:00:00Z",
    ],
    [
      "Monday after a Friday",
      schedule({ frequency: "weekdays" }),
      "2026-12-11T09:00:00Z",
      "2026-12-14T08:00:00Z",
    ],
    [
      "the chosen weekday",
      schedule({ frequency: "weekly", day: "monday" }),
      "2026-12-10T12:00:00Z",
      "2026-12-14T08:00:00Z",
    ],
    [
      "a week later on its own day",
      schedule({ frequency: "weekly", day: "thursday" }),
      "2026-12-10T08:30:00Z",
      "2026-12-17T08:00:00Z",
    ],
    [
      "a half hour in a +5:30 zone",
      schedule({ time: "09:30", timeZone: "Asia/Kolkata" }),
      "2026-12-10T00:00:00Z",
      "2026-12-10T04:00:00Z",
    ],
    [
      "across New York's date line",
      schedule({ time: "23:30", timeZone: "America/New_York" }),
      "2026-12-10T12:00:00Z",
      "2026-12-11T04:30:00Z",
    ],
    [
      "summer time in Paris",
      schedule({}),
      "2026-06-01T00:00:00Z",
      "2026-06-01T07:00:00Z",
    ],
    [
      "a time skipped by the clocks going forward, an hour later",
      schedule({ time: "02:30" }),
      "2026-03-29T00:00:00Z",
      "2026-03-29T01:30:00Z",
    ],
  ])("%s", (_name, value, after, expected) => {
    expect(
      getNextAutomationScheduleTime(value, new Date(after)).toISOString(),
    ).toBe(new Date(expected).toISOString());
  });
});

describe("getPreviousAutomationScheduleTime", () => {
  it.each([
    ["yesterday", schedule({}), "2026-12-10T08:00:00Z", "2026-12-09T08:00:00Z"],
    [
      "Friday before a Monday",
      schedule({ frequency: "weekdays" }),
      "2026-12-14T08:00:00Z",
      "2026-12-11T08:00:00Z",
    ],
    [
      "a week before",
      schedule({ frequency: "weekly", day: "monday" }),
      "2026-12-14T08:00:00Z",
      "2026-12-07T08:00:00Z",
    ],
  ])("%s", (_name, value, before, expected) => {
    expect(
      getPreviousAutomationScheduleTime(value, new Date(before)).toISOString(),
    ).toBe(new Date(expected).toISOString());
  });
});

describe("AutomationScheduleSchema", () => {
  it.each([
    [
      "a quarter past",
      { time: "09:15" },
      "Choose a time on the hour or half hour",
    ],
    [
      "an hour past 23",
      { time: "24:00" },
      "Choose a time on the hour or half hour",
    ],
    [
      "an unknown time zone",
      { timeZone: "Mars/Olympus" },
      "Choose a time zone",
    ],
    ["an offset", { timeZone: "+02:00" }, "Choose a time zone"],
  ])("refuses %s", (_name, overrides, message) => {
    const result = AutomationScheduleSchema.safeParse(schedule(overrides));
    expect(result.error?.issues[0]?.message).toBe(message);
  });

  it("accepts UTC", () => {
    expect(
      AutomationScheduleSchema.safeParse(schedule({ timeZone: "UTC" })).success,
    ).toBe(true);
  });
});
