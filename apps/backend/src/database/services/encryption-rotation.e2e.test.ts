import { invariant } from "@argos/util/invariant";
import { afterEach, beforeEach, expect, test } from "vitest";

import config from "@/config";
import { knex } from "@/database/knex";
import {
  GithubAccount,
  GitlabUser,
  OriginInstallation,
  SlackInstallation,
  TeamSamlConfig,
  Webhook,
} from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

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

const initialKey = config.get("encryption.key");

beforeEach(async () => {
  config.set("encryption.key", OLD_KEY);
  await setupDatabase();
});

afterEach(() => {
  config.set("encryption.key", initialKey);
});

/** One row in every encrypted column, encrypted with the configured key. */
async function createSecrets() {
  const team = await factory.Team.create({ inviteSecret: TEAM_INVITE_SECRET });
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
    GitlabUser.query().insert({
      name: "Jane",
      username: "jane",
      email: "jane@acme.com",
      gitlabId: 1,
      baseUrl: "https://gitlab.com",
      accessToken: "glab-access",
      accessTokenExpiresAt: new Date().toISOString(),
      refreshToken: "glab-refresh",
      lastLoggedAt: null,
    }),
    OriginInstallation.query().insert({
      originId: "i_1",
      targetSlug: "acme",
      targetId: "ns_1",
      token: "origin-secret",
      tokenExpiresAt: new Date().toISOString(),
    }),
    TeamSamlConfig.query().insert({
      accountId: account.id,
      idpEntityId: "https://idp.acme.com",
      ssoUrl: "https://idp.acme.com/sso",
      signingCertificate: "certificate",
      enabled: true,
    }),
  ]);
  return { team, invite, subscription, slack, githubAccount };
}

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

test("a rotation moves every secret to the new key", async () => {
  const { team, invite, subscription, slack, githubAccount } =
    await createSecrets();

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
    SlackInstallation.query().findById(slack.id),
    GithubAccount.query().findById(githubAccount.id),
    Webhook.query().first(),
  ]);
  expect(readSlack?.installation).toEqual(slack.installation);
  expect(readGithubAccount?.accessToken).toBe("gho_secret");
  invariant(readWebhook, "webhook not found");
  expect(URL.canParse(readWebhook.url)).toBe(true);

  // Running it again has nothing left to write.
  const stored = await readStoredValues();
  config.set("encryption.key", `${NEW_KEY},${OLD_KEY}`);
  await reencryptColumns();
  expect(await readStoredValues()).toEqual(stored);
});

test("a value no key decrypts is reported and left as it is", async () => {
  const [unreadable, readable] = await Promise.all([
    factory.GithubAccount.create({ accessToken: "gho_unreadable" }),
    factory.GithubAccount.create({ accessToken: "gho_readable" }),
  ]);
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
  const kept = await GithubAccount.query().findById(readable.id);
  expect(kept?.accessToken).toBe("gho_readable");
});
