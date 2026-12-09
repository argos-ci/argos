import { expect, type Page } from "@playwright/test";

import {
  ARGOS_ACTOR,
  recordAuditTrail,
  toAuditAccountRef,
} from "../apps/backend/src/audit-log/record";
import type {
  Account,
  Project,
  User,
} from "../apps/backend/src/database/models";
import { TeamUser } from "../apps/backend/src/database/models";
import { createUserAccount } from "../apps/backend/src/database/seeds";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner, getUniqueTestIdentifier, screenshot } from "./util";

loggedTest.beforeEach(async ({ auth, team }) => {
  await ensureTeamOwner({ team: team.team, user: auth.user });
});

/**
 * One entry for each kind of actor the log shows: the owner in the app,
 * through the CLI and through MCP with an agent, the team's Identity Provider,
 * and Argos. Recorded in order, so the page lists them the other way around.
 */
async function seedAuditLog(args: {
  id: string;
  team: Account;
  owner: User;
  project: Project;
}) {
  const { id, team, owner, project } = args;
  const [dana, walter] = await Promise.all([
    createUserAccount({
      email: `dana-${id}@acme.com`,
      name: "Dana Scully",
      slug: `dana-${id}`,
    }),
    createUserAccount({
      email: `walter-${id}@acme.com`,
      name: "Walter Skinner",
      slug: `walter-${id}`,
    }),
  ]);
  const accountId = team.id;
  const session = { type: "session" as const, user: owner };
  await recordAuditTrail({
    actor: { type: "scim" },
    action: "member.joined",
    accountId,
    data: {
      member: toAuditAccountRef(dana.account),
      level: "member",
      method: "scim",
    },
  });
  await recordAuditTrail({
    actor: session,
    action: "member.invited",
    accountId,
    data: { email: `fox-${id}@acme.com`, level: "contributor" },
  });
  await recordAuditTrail({
    actor: {
      type: "pat",
      user: owner,
      client: { source: "cli", agent: "claude-code" },
    },
    action: "member.level_changed",
    accountId,
    data: {
      member: toAuditAccountRef(dana.account),
      from: "member",
      to: "owner",
    },
  });
  await recordAuditTrail({
    actor: session,
    action: "project.updated",
    accountId,
    projectId: project.id,
    data: {
      changes: [
        { field: "private", from: false, to: true },
        { field: "defaultBaseBranch", from: "main", to: "develop" },
      ],
    },
  });
  await recordAuditTrail({
    actor: {
      type: "oauth",
      user: owner,
      client: { source: "mcp", agent: "claude" },
    },
    action: "project_token.revoked",
    accountId,
    data: { name: "GitHub Actions" },
  });
  await recordAuditTrail({
    actor: ARGOS_ACTOR,
    action: "member.removed",
    accountId,
    data: { member: toAuditAccountRef(walter.account) },
  });
}

async function selectFilter(page: Page, current: string, option: string) {
  await page.getByRole("combobox").filter({ hasText: current }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

loggedTest(
  "team audit log - entries",
  async ({ page, team, auth, project }, testInfo) => {
    const id = getUniqueTestIdentifier(testInfo);
    await seedAuditLog({ id, team: team.account, owner: auth.user, project });

    await page.goto(`/${team.account.slug}/settings/audit-log`);
    await expect(
      page.getByText(
        "changed the role of Dana Scully (dana-" +
          id +
          ") from member to owner",
      ),
    ).toBeVisible();
    await expect(
      page.getByText("Project API key revoked · MCP (Claude)"),
    ).toBeVisible();
    await expect(
      page.getByText("Member role changed · CLI (Claude Code)"),
    ).toBeVisible();
    await expect(page.getByText("Identity provider")).toBeVisible();
    await screenshot(page, "team-audit-log", {
      replacements: {
        [`dana-${id}`]: "dana",
        [`walter-${id}`]: "walter",
        [`fox-${id}`]: "fox",
      },
    });
  },
);

loggedTest(
  "team audit log - filter by action and user",
  async ({ page, team, auth, project }, testInfo) => {
    const id = getUniqueTestIdentifier(testInfo);
    await seedAuditLog({ id, team: team.account, owner: auth.user, project });
    if (!auth.account.name) {
      throw new Error("Account name not found");
    }

    await page.goto(`/${team.account.slug}/settings/audit-log`);
    await selectFilter(page, "Everyone", auth.account.name);
    await expect(page.getByText("Identity provider")).toBeHidden();
    await expect(page.getByRole("row")).toHaveCount(4);

    await selectFilter(page, "All actions", "Member role changed");
    await expect(page.getByRole("row")).toHaveCount(1);
    await expect(page).toHaveURL(/action=member\.level_changed/);
    await screenshot(page, "team-audit-log-filtered", {
      replacements: { [`dana-${id}`]: "dana" },
    });

    await selectFilter(page, "Member role changed", "Team deleted");
    await expect(
      page.getByText("No action matches these filters."),
    ).toBeVisible();
  },
);

loggedTest("team audit log - custom range", async ({ page, team }) => {
  // A fixed range, so the dates the field shows stay the same over time.
  await page.goto(
    `/${team.account.slug}/settings/audit-log?period=custom&from=2026-11-01&to=2026-11-30`,
  );
  await expect(
    page.getByRole("button", { name: "Custom range" }),
  ).toBeVisible();
  await expect(
    page.getByText("No action matches these filters."),
  ).toBeVisible();
  await screenshot(page, "team-audit-log-custom-range");
});

loggedTest("team audit log - empty", async ({ page, team }) => {
  await page.goto(`/${team.account.slug}/settings/audit-log`);
  await expect(page.getByText("Nothing recorded yet.")).toBeVisible();
  await screenshot(page, "team-audit-log-empty");
});

loggedTest(
  "team audit log - records a member removal",
  async ({ page, team }, testInfo) => {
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
    await expect(
      page.getByText(`removed Fox Mulder (fox-${id}) from the team`),
    ).toBeVisible();
    await expect(page.getByText("Member removed")).toBeVisible();
  },
);
