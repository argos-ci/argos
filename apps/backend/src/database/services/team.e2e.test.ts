import { expect, test } from "vitest";

import { factory, setupDatabase } from "@/database/testing";

import { createTeamAccount, createTeamAccountForUser } from "./team";

test("a new team starts with a $5,000 spend limit that pauses builds", async () => {
  await setupDatabase();
  const owner = await factory.User.create();
  const account = await createTeamAccount({ name: "Acme", ownerId: owner.id });
  expect(account).toMatchObject({
    meteredSpendLimitByPeriod: 5000,
    blockWhenSpendLimitIsReached: true,
  });
});

test("a user creates up to 10 teams a day from the app", async () => {
  await setupDatabase();
  const owner = await factory.User.create();
  for (let i = 0; i < 10; i++) {
    await createTeamAccountForUser({ name: `Team ${i}`, ownerId: owner.id });
  }
  await expect(
    createTeamAccountForUser({ name: "One more", ownerId: owner.id }),
  ).rejects.toThrow(
    "You can create up to 10 teams a day. Try again in 24 hours.",
  );
});
