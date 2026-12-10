import { describe, expect, it } from "vitest";

import { formatWaitDuration, toDuration } from "./duration";

describe("toDuration", () => {
  it.each([
    [45, { amount: 45, unit: "minutes" }],
    [120, { amount: 2, unit: "hours" }],
    [90, { amount: 90, unit: "minutes" }],
    [1440, { amount: 1, unit: "days" }],
    [1500, { amount: 25, unit: "hours" }],
  ])("reads %i minutes as %o", (minutes, expected) => {
    expect(toDuration(minutes)).toEqual(expected);
  });
});

describe("formatWaitDuration", () => {
  it.each([
    [1, "1 minute"],
    [30, "30 minutes"],
    [60, "1 hour"],
    [2880, "2 days"],
    [0, null],
    [Number.NaN, null],
    [1.5, null],
  ])("formats %d minutes as %s", (minutes, expected) => {
    expect(formatWaitDuration(minutes)).toBe(expected);
  });
});
