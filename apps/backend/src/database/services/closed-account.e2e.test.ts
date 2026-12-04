import { addMonths } from "@argos/util/date";
import { beforeEach, describe, expect, it } from "vitest";

import { ClosedAccount } from "@/database/models";
import { setupDatabase } from "@/database/testing";

import { purgeClosedAccounts } from "./closed-account";

describe("purgeClosedAccounts", () => {
  beforeEach(async () => {
    await setupDatabase();
  });

  it("drops the logins after a year and the record after five", async () => {
    const now = new Date();
    const closedMonthsAgo = [11, 13, 59, 61];
    await ClosedAccount.query().insert(
      closedMonthsAgo.map((months, index) => ({
        createdAt: addMonths(now, -months).toISOString(),
        accountId: String(index + 1),
        userId: String(index + 1),
        reason: "requested" as const,
        name: `Closed ${months} months ago`,
        emails: [`closed-${months}@example.com`],
        logins: {
          slug: `closed-${months}`,
          github: null,
          gitlab: null,
          google: null,
        },
      })),
    );

    await purgeClosedAccounts(now);

    const records = await ClosedAccount.query().orderBy("accountId");
    expect(
      records.map((record) => ({
        name: record.name,
        emails: record.emails,
        logins: record.logins?.slug ?? null,
      })),
    ).toEqual([
      {
        name: "Closed 11 months ago",
        emails: ["closed-11@example.com"],
        logins: "closed-11",
      },
      {
        name: "Closed 13 months ago",
        emails: ["closed-13@example.com"],
        logins: null,
      },
      {
        name: "Closed 59 months ago",
        emails: ["closed-59@example.com"],
        logins: null,
      },
    ]);
  });
});
