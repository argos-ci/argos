import { afterEach, describe, expect, it, vi } from "vitest";

import type { TimeSeriesGroupBy } from "@/gql/graphql";

import { getCSVName } from "./analytics-csv";

describe("getCSVName", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["Asia/Tokyo", "America/Los_Angeles"])(
    "names the file after the selected days in %s",
    (timeZone) => {
      vi.stubEnv("TZ", timeZone);

      const name = getCSVName({
        account: "acme",
        unit: "builds",
        from: new Date(2026, 10, 10),
        to: new Date(2026, 10, 12, 23, 59, 59, 999),
        groupBy: "day" as TimeSeriesGroupBy,
      });

      expect(name).toBe("acme-builds-2026-11-10-2026-11-12-day.csv");
    },
  );
});
