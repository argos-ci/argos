import { expect } from "@playwright/test";

import {
  OAuthGrant,
  OAuthGrantAccount,
  TeamUser,
  UserAccessToken,
  UserAccessTokenScope,
} from "../apps/backend/src/database/models";
import {
  createOAuthClient,
  createProject,
  createUserAccount,
} from "../apps/backend/src/database/seeds";
import { hashToken } from "../apps/backend/src/database/services/crypto";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner, getUniqueTestIdentifier, screenshot } from "./util";

loggedTest.beforeEach(async ({ auth, team }) => {
  await ensureTeamOwner({ team: team.team, user: auth.user });
});

loggedTest("team settings - general", async ({ page, team }) => {
  await page.goto(`/${team.account.slug}/settings`);
  await expect(
    page.getByRole("heading", { name: "Team Settings" }),
  ).toBeVisible();
  await expect(page.getByText("Team Name")).toBeVisible();
  await page.getByLabel("URL namespace").fill("acme");
  await screenshot(page, "team-settings-general");
});

loggedTest("team settings - billing", async ({ page, team }) => {
  await page.goto(`/${team.account.slug}/settings/billing`);
  await expect(page.getByRole("heading", { name: "Plan" })).toBeVisible();
  await expect(page.getByText("Current period")).toBeVisible();
  await screenshot(page, "team-settings-billing");
});

loggedTest("team settings - members", async ({ page, team, auth }) => {
  await page.goto(`/${team.account.slug}/settings/members`);
  await expect(page.getByRole("heading", { name: "Members" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Default access role" }),
  ).toBeVisible();
  if (!auth.account.name) {
    throw new Error("Account name not found");
  }
  await expect(page.getByText(auth.account.name)).toBeVisible();
  await screenshot(page, "team-settings-members", {
    replacements: {
      [auth.account.slug]: "john-doe",
      [auth.account.name]: "John Doe",
    },
  });
});

loggedTest("team settings - tokens", async ({ page, team, project }) => {
  await createProject({ accountId: team.account.id, name: "glitter" });
  await page.goto(`/${team.account.slug}/settings/tokens`);
  await expect(
    page.getByRole("heading", { name: "Project tokens" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Create token" }).click();
  const dialog = page.getByRole("dialog", { name: "Create Project Token" });
  await dialog.getByRole("textbox", { name: "Token name" }).fill("Monorepo CI");
  await dialog.getByRole("checkbox", { name: project.name }).click();
  await dialog.getByRole("checkbox", { name: "glitter" }).click();
  await dialog.getByRole("radio", { name: "Advanced" }).click();
  await dialog.getByRole("checkbox", { name: /Read media/ }).click();
  await dialog.getByRole("checkbox", { name: /Upload media/ }).click();
  await dialog.getByRole("combobox").click();
  await page.getByRole("option", { name: "No expiration" }).click();
  await dialog.getByRole("button", { name: "Create token" }).click();

  const confirmDialog = page.getByRole("alertdialog", {
    name: "Create a Token That Never Expires?",
  });
  await confirmDialog
    .getByRole("button", { name: "Create without expiration" })
    .click();
  const createdDialog = page.getByRole("dialog", {
    name: "Project Token Created",
  });
  await createdDialog.getByRole("button", { name: "Close" }).click();
  await expect(createdDialog).toBeHidden();

  const row = page.getByRole("row").filter({ hasText: "Monorepo CI" });
  await expect(row).toContainText(`glitter, ${project.name}`);
  await expect(row).toContainText(
    "Upload builds, Upload deployments, Read projects",
  );
  await screenshot(page, "team-settings-tokens");
});

loggedTest("team settings - integrations", async ({ page, team }) => {
  await page.goto(`/${team.account.slug}/settings/integrations`);
  await expect(page.getByRole("heading", { name: "Slack" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "GitLab" })).toBeVisible();
  await screenshot(page, "team-settings-integrations");
});

loggedTest("team settings - authentication", async ({ page, team }) => {
  await page.goto(`/${team.account.slug}/settings/authentication`);
  await expect(
    page.getByRole("heading", { name: "Team domains" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "SAML Single Sign-On" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading").filter({
      hasText: /^(Team domains|GitHub Single Sign-On|SAML Single Sign-On)$/,
    }),
  ).toHaveText([
    "Team domains",
    "GitHub Single Sign-On",
    "SAML Single Sign-On",
  ]);
  await screenshot(page, "team-settings-authentication");
});

loggedTest(
  "team settings - provision members with SCIM",
  async ({ page, team }, testInfo) => {
    const id = getUniqueTestIdentifier(testInfo);
    await page.goto(`/${team.account.slug}/settings/authentication`);
    await expect(
      page.getByRole("heading", { name: "SCIM Provisioning" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Generate token" }).click();
    const generateDialog = page.getByRole("dialog", {
      name: "Generate SCIM Token",
    });
    await generateDialog
      .getByRole("button", { name: "Generate token" })
      .click();
    const createdDialog = page.getByRole("dialog", {
      name: "SCIM Token Generated",
    });
    const token = await createdDialog.locator("code").textContent();
    expect(token).toMatch(/^argos_scim_/);
    await createdDialog.getByRole("button", { name: "Close" }).click();
    await expect(createdDialog).toBeHidden();
    await expect(page.getByText("never used")).toBeVisible();
    await expect(page.getByText("Your team has a single owner.")).toBeVisible();
    await screenshot(page, "team-settings-scim");

    // What the Identity Provider does with it.
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/scim+json",
    };
    const provisioned = await page.request.post("/scim/v2/Users", {
      headers,
      data: {
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
        userName: `fox-${id}@acme.com`,
        displayName: "Fox Mulder",
        emails: [{ value: `fox-${id}@acme.com`, primary: true }],
        active: true,
      },
    });
    expect(provisioned.status()).toBe(201);

    // This server is single-domain, where the app's own routes come first.
    const filter = encodeURIComponent(`userName eq "fox-${id}@acme.com"`);
    const lookup = await page.request.get(`/scim/v2/Users?filter=${filter}`, {
      headers,
    });
    expect(lookup.headers()["content-type"]).toContain("application/scim+json");
    expect((await lookup.json()).totalResults).toBe(1);

    await page.goto(`/${team.account.slug}/settings/members`);
    await expect(
      page.getByRole("row").filter({ hasText: "Fox Mulder" }),
    ).toBeVisible();

    await page.goto(`/${team.account.slug}/settings/authentication`);
    await page.getByRole("button", { name: "Revoke", exact: true }).click();
    const revokeDialog = page.getByRole("alertdialog", {
      name: "Revoke SCIM Token",
    });
    await revokeDialog.getByRole("button", { name: "Revoke token" }).click();
    await expect(revokeDialog).toBeHidden();
    await expect(page.getByText("No SCIM token")).toBeVisible();

    const rejected = await page.request.patch(
      `/scim/v2/Users/${(await provisioned.json()).id}`,
      {
        headers,
        data: {
          schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
          Operations: [{ op: "replace", value: { active: false } }],
        },
      },
    );
    expect(rejected.status()).toBe(401);
  },
);

loggedTest(
  "team settings - remove a member from the team",
  async ({ page, team }, testInfo) => {
    const id = getUniqueTestIdentifier(testInfo);
    const member = await createUserAccount({
      email: `dana-${id}@acme.com`,
      name: "Dana Scully",
      slug: `dana-${id}`,
    });
    await TeamUser.query().insert({
      teamId: team.team.id,
      userId: member.user.id,
      userLevel: "member",
    });

    await page.goto(`/${team.account.slug}/settings/members`);
    const row = page.getByRole("row").filter({ hasText: "Dana Scully" });
    await expect(row).toBeVisible();

    await row.locator("button:has(.lucide-ellipsis-vertical)").click();
    await page.getByRole("option", { name: "Remove from Team" }).click();

    // The whole point of the guard: the dialog is driven by a controlled
    // `Modal`, and a mismatched prop left it permanently closed — the menu
    // item worked, and nothing happened.
    const dialog = page.getByRole("alertdialog");
    await expect(
      dialog.getByRole("heading", { name: "Remove Team Member" }),
    ).toBeVisible();

    await dialog.getByRole("button", { name: "Remove from Team" }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toBeHidden();
    expect(
      await TeamUser.query().findOne({
        teamId: team.team.id,
        userId: member.user.id,
      }),
    ).toBeUndefined();
  },
);

loggedTest(
  "team settings - revoke the access of member tokens and applications",
  async ({ page, team }, testInfo) => {
    const id = getUniqueTestIdentifier(testInfo);
    const member = await createUserAccount({
      email: `walter-${id}@acme.com`,
      name: "Walter Skinner",
      slug: `walter-${id}`,
    });
    await TeamUser.query().insert({
      teamId: team.team.id,
      userId: member.user.id,
      userLevel: "member",
    });
    const token = await UserAccessToken.query().insertAndFetch({
      userId: member.user.id,
      name: "Release script",
      token: hashToken(UserAccessToken.generateToken()),
      source: "user",
      expireAt: null,
      lastUsedAt: null,
    });
    await UserAccessTokenScope.query().insert({
      userAccessTokenId: token.id,
      accountId: team.account.id,
    });
    const client = await createOAuthClient({
      clientId: `acme-dashboard-${id}`,
      clientName: "Acme dashboard",
      redirectUris: ["http://localhost/callback"],
    });
    const grant = await OAuthGrant.query().insertAndFetch({
      userId: member.user.id,
      oauthClientId: client.id,
      scopes: ["profile", "projects:read"],
      lastUsedAt: null,
      revokedAt: null,
    });
    await OAuthGrantAccount.query().insert({
      oauthGrantId: grant.id,
      accountId: team.account.id,
    });

    await page.goto(`/${team.account.slug}/settings/tokens`);
    const tokenRow = page
      .getByRole("row")
      .filter({ hasText: "Release script" });
    await expect(tokenRow).toContainText("Walter Skinner");
    const appRow = page.getByRole("row").filter({ hasText: "Acme dashboard" });
    await expect(appRow).toContainText("Walter Skinner");
    await screenshot(page, "team-settings-member-access");

    await tokenRow
      .getByRole("button", { name: "Release script options" })
      .click();
    await page.getByRole("option", { name: "Revoke access" }).click();
    const tokenDialog = page.getByRole("alertdialog", {
      name: "Revoke Token Access",
    });
    await tokenDialog.getByRole("button", { name: "Revoke access" }).click();
    await expect(tokenDialog).toBeHidden();
    await expect(tokenRow).toBeHidden();

    await appRow
      .getByRole("button", { name: "Acme dashboard options" })
      .click();
    await page.getByRole("option", { name: "Revoke access" }).click();
    const appDialog = page.getByRole("alertdialog", {
      name: "Revoke Application Access",
    });
    await appDialog.getByRole("button", { name: "Revoke access" }).click();
    await expect(appDialog).toBeHidden();
    await expect(appRow).toBeHidden();

    await page.reload();
    await expect(
      page.getByText("No member has a token with access to this team."),
    ).toBeVisible();
    await expect(
      page.getByText("No member has authorized an application on this team."),
    ).toBeVisible();
  },
);

loggedTest(
  "team settings - audit log",
  async ({ page, team, auth }, testInfo) => {
    const id = getUniqueTestIdentifier(testInfo);
    const member = await createUserAccount({
      email: `fox-${id}@acme.com`,
      name: "Fox Mulder",
      slug: `fox-${id}`,
    });
    await TeamUser.query().insert({
      teamId: team.team.id,
      userId: member.user.id,
      userLevel: "member",
    });

    await page.goto(`/${team.account.slug}/settings/members`);
    const row = page.getByRole("row").filter({ hasText: "Fox Mulder" });
    await row.locator("button:has(.lucide-ellipsis-vertical)").click();
    await page.getByRole("option", { name: "Remove from Team" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Remove from Team" }).click();
    await expect(dialog).toBeHidden();

    await page.goto(`/${team.account.slug}/settings/audit-log`);
    const entry = page.getByText(
      `removed Fox Mulder (fox-${id}) from the team`,
    );
    await expect(entry).toBeVisible();
    if (!auth.account.name) {
      throw new Error("Account name not found");
    }
    await screenshot(page, "team-settings-audit-log", {
      replacements: {
        [auth.account.name]: "John Doe",
        [`fox-${id}`]: "fox",
      },
    });

    await page.getByRole("combobox").filter({ hasText: "All actions" }).click();
    await page.getByRole("option", { name: "Member invited" }).click();
    await expect(
      page.getByText("No action matches these filters."),
    ).toBeVisible();
    await expect(entry).toBeHidden();
  },
);
