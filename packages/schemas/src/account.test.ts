import { describe, expect, it } from "vitest";

import { TeamNameSchema } from "./account";

describe("TeamNameSchema", () => {
  it.each(["Acme", "Test Pilots", "Testing", "Contest"])(
    "accepts %s",
    (name) => {
      expect(TeamNameSchema.safeParse(name).success).toBe(true);
    },
  );

  it.each(["test", "Test", "TEST", "  test  "])("refuses %j", (name) => {
    const result = TeamNameSchema.safeParse(name);
    expect(result.error?.issues[0]?.message).toBe(
      "“Test” is too generic for a team name. Use your company or project name.",
    );
  });

  it("refuses an empty name", () => {
    const result = TeamNameSchema.safeParse("   ");
    expect(result.error?.issues[0]?.message).toBe("Name is required.");
  });
});
