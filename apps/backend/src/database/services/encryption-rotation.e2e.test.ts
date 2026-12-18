import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";

import config from "@/config";
import { knex } from "@/database/knex";
import * as models from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { checkIsEncryptedModel } from "../util/encrypted-model";
import { findAutomationEmailSubscription } from "./automation-email-subscription";
import { encrypt } from "./encrypt";
import {
  getEncryptedColumns,
  inspectEncryptedColumns,
  reencryptColumns,
} from "./encryption-rotation";
import { findTeamByInviteSecret, findTeamInviteBySecret } from "./team-invite";

const OLD_KEY = "a".repeat(64);
const NEW_KEY = "b".repeat(64);

const TEAM_INVITE_SECRET = "team-invite-secret-1";

const rotationTest = test.extend<{
  /** An empty database, written with `OLD_KEY`. */
  database: void;
  /** One row in every encrypted column. */
  secrets: {
    team: models.Team;
    invite: models.TeamInvite;
    subscription: models.AutomationEmailSubscription;
    slack: models.SlackInstallation;
    githubAccount: models.GithubAccount;
  };
  githubAccounts: {
    unreadable: models.GithubAccount;
    readable: models.GithubAccount;
  };
}>({
  database: async ({}, use) => {
    const initialKey = config.get("encryption.key");
    config.set("encryption.key", OLD_KEY);
    await setupDatabase();
    await use(undefined);
    config.set("encryption.key", initialKey);
  },
  secrets: async ({ database: _database }, use) => {
    const team = await factory.Team.create({
      inviteSecret: TEAM_INVITE_SECRET,
    });
    const account = await factory.TeamAccount.create({
      teamId: team.id,
      gitlabAccessToken: "glpat-secret",
    });
    const [invite, subscription, slack, githubAccount] = await Promise.all([
      factory.TeamInvite.create({ teamId: team.id }),
      factory.AutomationEmailSubscription.create(),
      factory.SlackInstallation.create(),
      factory.GithubAccount.create({ accessToken: "gho_secret" }),
      factory.GithubInstallation.create({ githubToken: "ghs_secret" }),
      factory.DiscordWebhook.create({ accountId: account.id }),
      factory.MsTeamsWebhook.create({ accountId: account.id }),
      factory.Webhook.create({ accountId: account.id }),
      factory.GitlabUser.create(),
      factory.OriginInstallation.create({ token: "origin-secret" }),
      factory.TeamSamlConfig.create({ accountId: account.id }),
    ]);
    await use({ team, invite, subscription, slack, githubAccount });
  },
  githubAccounts: async ({ database: _database }, use) => {
    const [unreadable, readable] = await Promise.all([
      factory.GithubAccount.create({ accessToken: "gho_unreadable" }),
      factory.GithubAccount.create({ accessToken: "gho_readable" }),
    ]);
    await use({ unreadable, readable });
  },
});

async function readStoredValues() {
  const columns = await Promise.all(
    getEncryptedColumns().map(({ table, column }) =>
      knex(table).whereNotNull(column).orderBy(column).pluck(column),
    ),
  );
  return columns.flat();
}

test("the models declare every encrypted column", () => {
  expect(
    getEncryptedColumns()
      .map(({ table, column }) => `${table}.${column}`)
      .sort(),
  ).toEqual([
    "accounts.gitlabAccessToken",
    "automation_email_subscriptions.secret",
    "discord_webhooks.url",
    "github_accounts.accessToken",
    "github_installations.githubToken",
    "gitlab_users.accessToken",
    "gitlab_users.refreshToken",
    "ms_teams_webhooks.url",
    "origin_installations.token",
    "slack_installations.installation",
    "team_invites.secret",
    "team_saml_configs.signingCertificate",
    "teams.inviteSecret",
    "webhooks.secret",
    "webhooks.url",
  ]);
});

// The rotation finds the models through the index: a model left out of it
// keeps its values on the old key, and loses them when the key is retired.
test("every encrypted model is in the models index", async () => {
  const directory = join(import.meta.dirname, "../models");
  const files = (await readdir(directory)).filter(
    (file) =>
      file.endsWith(".ts") && !file.endsWith(".test.ts") && file !== "index.ts",
  );
  const indexed = new Set<unknown>(Object.values(models));
  const missing: string[] = [];
  for (const file of files) {
    const module: Record<string, unknown> = await import(join(directory, file));
    for (const value of Object.values(module)) {
      if (checkIsEncryptedModel(value) && !indexed.has(value)) {
        missing.push(`${value.name} (${file})`);
      }
    }
  }
  expect(files.length).toBeGreaterThan(0);
  expect(missing).toEqual([]);
});

rotationTest(
  "a rotation moves every secret to the new key",
  async ({ secrets }) => {
    const { team, invite, subscription, slack, githubAccount } = secrets;

    async function expectLinksToResolve() {
      expect((await findTeamByInviteSecret(TEAM_INVITE_SECRET))?.id).toBe(
        team.id,
      );
      expect((await findTeamInviteBySecret(invite.secret))?.email).toBe(
        invite.email,
      );
      expect(
        (await findAutomationEmailSubscription(subscription.secret))?.id,
      ).toBe(subscription.id);
    }

    // Each column holds one value, encrypted with the first key or another.
    async function expectEveryColumn(counts: {
      current: number;
      previous: number;
    }) {
      expect(await inspectEncryptedColumns()).toEqual(
        getEncryptedColumns().map(({ table, column }) => ({
          name: `${table}.${column}`,
          ...counts,
          unreadableIds: [],
        })),
      );
    }

    // Servers write with the new key, rows still use the old one.
    config.set("encryption.key", `${NEW_KEY},${OLD_KEY}`);
    await expectLinksToResolve();
    await expectEveryColumn({ current: 0, previous: 1 });

    await reencryptColumns();

    config.set("encryption.key", NEW_KEY);
    await expectEveryColumn({ current: 1, previous: 0 });
    await expectLinksToResolve();
    const [readSlack, readGithubAccount, readWebhook] = await Promise.all([
      models.SlackInstallation.query().findById(slack.id).throwIfNotFound(),
      models.GithubAccount.query().findById(githubAccount.id).throwIfNotFound(),
      models.Webhook.query().first().throwIfNotFound(),
    ]);
    expect(readSlack.installation).toEqual(slack.installation);
    expect(readGithubAccount.accessToken).toBe("gho_secret");
    expect(URL.canParse(readWebhook.url)).toBe(true);

    // Running it again has nothing left to write.
    const stored = await readStoredValues();
    config.set("encryption.key", `${NEW_KEY},${OLD_KEY}`);
    await reencryptColumns();
    expect(await readStoredValues()).toEqual(stored);
  },
);

rotationTest(
  "a value no key decrypts is reported and left as it is",
  async ({ githubAccounts: { unreadable, readable } }) => {
    config.set("encryption.key", "c".repeat(64));
    const lost = encrypt("gho_unreadable");
    await knex("github_accounts")
      .where({ id: unreadable.id })
      .update({ accessToken: lost });

    config.set("encryption.key", `${NEW_KEY},${OLD_KEY}`);
    await reencryptColumns();

    const reports = await inspectEncryptedColumns();
    expect(
      reports.find((report) => report.name === "github_accounts.accessToken"),
    ).toEqual({
      name: "github_accounts.accessToken",
      current: 1,
      previous: 0,
      unreadableIds: [unreadable.id],
    });
    const stored = await knex("github_accounts")
      .where({ id: unreadable.id })
      .first("accessToken");
    expect(stored.accessToken).toBe(lost);
    const [loaded, kept] = await Promise.all([
      models.GithubAccount.query().findById(unreadable.id).throwIfNotFound(),
      models.GithubAccount.query().findById(readable.id).throwIfNotFound(),
    ]);
    // Loading the row still works, so the pages around it don't fail.
    expect(loaded.accessToken).toBe(lost);
    expect(kept.accessToken).toBe("gho_readable");
  },
);
