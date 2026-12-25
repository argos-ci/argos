import { expect } from "@playwright/test";

import {
  Commit,
  GithubAccount,
  GithubPullRequest,
  ProjectToken,
  ProjectTokenProject,
  ProjectUser,
  ScreenshotBucket,
} from "../apps/backend/src/database/models";
import {
  createProject,
  createStackedPullRequestsScenario,
  createUserAccount,
} from "../apps/backend/src/database/seeds";
import { insertProjectToken } from "../apps/backend/src/database/services/project-token";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner, getUniqueTestIdentifier, screenshot } from "./util";

loggedTest("project builds", async ({ page, auth, team, project, builds }) => {
  await ensureTeamOwner({ team: team.team, user: auth.user });
  void builds;
  await page.goto(`/${team.account.slug}/${project.name}`);
  await expect(page.getByRole("tab", { name: "Deployments" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Builds" })).toBeVisible();
  await screenshot(page, "project-builds");
});

loggedTest(
  "project builds - a title opens the build, a number the pull request",
  async ({ page, auth, team, project }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const { bottomBuild } = await createStackedPullRequestsScenario({
      projectId: project.id,
    });
    await page.goto(`/${team.account.slug}/${project.name}`);
    const number = page.getByRole("link", { name: "#101", exact: true });
    await expect(number).toBeVisible();
    await screenshot(page, "project-builds-pull-requests");

    // Answered here: the test has no business on github.com.
    await page
      .context()
      .route("https://github.com/**", (route) =>
        route.fulfill({ contentType: "text/html", body: "" }),
      );
    const popupPromise = page.waitForEvent("popup");
    await number.click();
    const popup = await popupPromise;
    await popup.waitForURL(/\/sparkle\/pull\/101$/);
    await popup.close();

    await page.getByText("Add the order summary", { exact: true }).click();
    await page.waitForURL(`**/${project.name}/builds/${bottomBuild.number}**`);
  },
);

loggedTest(
  "project builds - filters on the author of the pull requests",
  async ({ page, auth, team, project }, testInfo) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    await createStackedPullRequestsScenario({ projectId: project.id });
    const login = `ada-${getUniqueTestIdentifier(testInfo)}`;
    // Her picture does not load, so her initial shows.
    await page.route("https://github.com/**", (route) =>
      route.fulfill({ status: 404 }),
    );
    const ada = await GithubAccount.query().insertAndFetch({
      githubId: 92000000 + Number(project.id),
      login,
      name: "Ada Lovelace",
      type: "user",
    });
    const { githubRepositoryId } = await project.$query();
    await GithubPullRequest.query()
      .where({ githubRepositoryId, number: 101 })
      .patch({ creatorId: ada.id });

    await page.goto(`/${team.account.slug}/${project.name}`);
    const refactor = page.getByText("Refactor the order summary card");
    await expect(refactor).toBeVisible();

    await page.getByRole("combobox", { name: "Pull request author" }).click();
    await page.getByPlaceholder("Find author…").fill("lovel");
    await page.getByRole("option", { name: "Ada Lovelace" }).click();
    await expect(refactor).toBeHidden();
    await expect(page.getByText("Add the order summary")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`author=${login}`));
    await expect(
      page.getByRole("img", { name: "Pull request by Ada Lovelace" }).first(),
    ).toHaveText("A");
    await screenshot(page, "project-builds-author");
  },
);

loggedTest(
  "project builds - a merge commit shows the title of its pull request",
  async ({ page, auth, team, project }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const { bottomBuild } = await createStackedPullRequestsScenario({
      projectId: project.id,
    });
    // The build of `main` once the pull request is merged.
    await bottomBuild.$query().patch({ githubPullRequestId: null });
    const bucket = await ScreenshotBucket.query().patchAndFetchById(
      bottomBuild.compareScreenshotBucketId,
      { branch: "main" },
    );
    await Commit.query().insert({
      projectId: project.id,
      sha: bucket.commit,
      title: "Merge pull request #101 from acme/feat/summary",
      authorName: "Ada Lovelace",
      source: "cli",
      jobStatus: "complete",
    });

    await page.goto(`/${team.account.slug}/${project.name}`);
    const title = page.getByText("Add the order summary (#101)");
    await expect(title).toBeVisible();
    await expect(page.getByText("Merge pull request")).toBeHidden();
    await expect(
      page.getByRole("link", { name: "main", exact: true }),
    ).toBeVisible();
    await screenshot(page, "project-builds-merge-commit");

    // The tooltip has the message of the commit as GitHub wrote it.
    await title.hover();
    await expect(
      page.getByText("Merge pull request #101 from acme/feat/summary").first(),
    ).toBeVisible();
  },
);

loggedTest(
  "getting started - replace the project's own tokens",
  async ({ page, team, auth }, testInfo) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const id = getUniqueTestIdentifier(testInfo);
    const project = await createProject({
      accountId: team.account.id,
      name: `onboarding-${id}`,
    });
    const other = await createProject({
      accountId: team.account.id,
      name: `other-${id}`,
    });
    await insertProjectToken({
      accountId: team.account.id,
      name: "Monorepo CI",
      token: ProjectToken.generateToken(),
      permissions: ["builds:write"],
      projectIds: [project.id, other.id],
    });

    await page.goto(`/${team.account.slug}/${project.name}`);
    await page.getByRole("button", { name: "Generate API key" }).click();
    const dialog = page.getByRole("alertdialog", {
      name: "Delete Existing API Key?",
    });
    // Deleting a token linked to other projects too would break them.
    await expect(dialog.getByRole("listitem")).toHaveText([/^Default token/]);
    // The page shows a loader for as long as it waits for a first build.
    const stabilize = { waitForAriaBusy: false };
    await screenshot(page, "project-getting-started-existing-token", {
      element: dialog,
      stabilize,
    });
    await dialog.getByRole("button", { name: "Delete and generate" }).click();
    await expect(dialog).toBeHidden();

    const step = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name: "Install Argos" }) });
    await expect(step).toContainText("Your project API key is ready.");
    const token = await step.locator("pre code").first().textContent();
    if (!token) {
      throw new Error("Token not shown");
    }
    expect(token).toMatch(/^argos_/);
    await expect(step.locator("pre code").nth(1)).toContainText(token);
    await screenshot(page, "project-getting-started-token", {
      element: step,
      stabilize,
      replacements: { [token]: "argos_0123456789abcdefghijklmnopqrstuvwx" },
    });

    const tokens = await ProjectToken.query()
      .whereIn(
        "id",
        ProjectTokenProject.query()
          .select("projectTokenId")
          .where("projectId", project.id),
      )
      .orderBy("name");
    expect(tokens.map((token) => token.name)).toEqual([
      "Getting started",
      "Monorepo CI",
    ]);
  },
);

loggedTest("project settings", async ({ page, team, auth, project }) => {
  await ensureTeamOwner({ team: team.team, user: auth.user });
  await page.goto(`/${team.account.slug}/${project.name}/settings`);
  await expect(
    page.getByRole("heading", { name: "Project Settings" }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Deployments" })).toBeVisible();

  void auth;

  const sections: {
    name: string;
    id: string;
    replacements?: Record<string, string>;
  }[] = [
    {
      name: "General",
      id: "general",
      replacements: { [team.account.slug]: "acme" },
    },
    { name: "Authentication", id: "authentication" },
    { name: "Access management", id: "access-management" },
    { name: "Git", id: "git" },
    { name: "Baseline builds", id: "baseline-builds" },
    { name: "Diff sensitivity", id: "diff-sensitivity" },
    { name: "Flaky detection", id: "flaky-detection" },
    { name: "Deployments", id: "deployments" },
  ];

  const settingsUrl = `/${team.account.slug}/${project.name}/settings`;

  for (const section of sections) {
    await page.getByRole("link", { name: section.name, exact: true }).click();
    const expectedUrl =
      section.id === "general" ? settingsUrl : `${settingsUrl}/${section.id}`;
    await page.waitForURL(expectedUrl);
    await expect(
      page.getByRole("link", { name: section.name, exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await screenshot(page, `project-settings-${section.id}`, {
      replacements: section.replacements,
    });
  }
});

loggedTest(
  "project settings - change the diff sensitivity",
  async ({ page, team, auth, project }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    await page.goto(
      `/${team.account.slug}/${project.name}/settings/diff-sensitivity`,
    );
    const slider = page.getByRole("slider", { name: "Diff sensitivity" });
    await expect(slider).toHaveAttribute("aria-valuetext", /^Standard:/);

    await page.getByRole("button", { name: "Tolerant" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved");
    await page.reload();
    await expect(slider).toHaveAttribute("aria-valuetext", /^Tolerant:/);

    const custom = page.getByRole("switch", { name: /Custom detectors/ });
    await custom.click();
    const colorThreshold = page.getByRole("spinbutton", {
      name: "Color threshold of detector 1",
    });
    await expect(colorThreshold).toHaveValue("0.2");
    await colorThreshold.fill("0.25");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved");
    await page.reload();
    await expect(custom).toBeChecked();
    await expect(colorThreshold).toHaveValue("0.25");
    await expect(
      page.getByRole("textbox", { name: "Minimum area of detector 2" }),
    ).toHaveValue("10%");
  },
);

loggedTest(
  "project settings - remove a contributor from the project",
  async ({ page, team, auth, project }, testInfo) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    const id = getUniqueTestIdentifier(testInfo);
    const contributor = await createUserAccount({
      email: `fox-${id}@acme.com`,
      name: "Fox Mulder",
      slug: `fox-${id}`,
    });
    await ProjectUser.query().insert({
      projectId: project.id,
      userId: contributor.user.id,
      userLevel: "viewer",
    });

    await page.goto(
      `/${team.account.slug}/${project.name}/settings/access-management`,
    );
    const row = page.getByRole("row").filter({ hasText: "Fox Mulder" });
    await expect(row).toBeVisible();
    await row.getByRole("button").last().click();
    await page.getByRole("option", { name: "Remove from Project" }).click();

    const dialog = page.getByRole("alertdialog");
    await expect(
      dialog.getByRole("heading", { name: "Remove Project contributor" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Remove from Project" }).click();
    await expect(row).toBeHidden();
  },
);

loggedTest(
  "project settings - transfer the project to another account",
  async ({ page, team, auth, project }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    await page.goto(`/${team.account.slug}/${project.name}/settings`);
    await page.getByRole("button", { name: "Transfer" }).click();

    const dialog = page.getByRole("dialog", { name: "Transfer Project" });
    await dialog.getByRole("combobox").click();
    await page.getByRole("option", { disabled: false }).click();
    await dialog.getByRole("button", { name: "Continue" }).click();
    const name = `${project.name}-moved`;
    await dialog.getByRole("textbox", { name: "New Project name" }).fill(name);
    await dialog.getByRole("button", { name: "Transfer" }).click();

    // The old address no longer leads to the project.
    await page.waitForURL(`/${auth.account.slug}/${name}/settings`);
    await expect(page.getByText(/^Project transferred to/)).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("textbox", { name: "Project name", exact: true }),
    ).toHaveValue(name);
  },
);

loggedTest(
  "project settings - rotate a project token",
  async ({ page, team, auth, project }) => {
    await ensureTeamOwner({ team: team.team, user: auth.user });
    await page.goto(
      `/${team.account.slug}/${project.name}/settings/authentication`,
    );
    const previousRow = page
      .getByRole("row")
      .filter({ hasText: "Default token" });
    await expect(previousRow).toBeVisible();

    await page.getByRole("button", { name: "Create API key" }).click();
    // One box, and it is the one the title names. Nesting a `Dialog` inside
    // another leaves a second `aria-modal` around it with nothing to name it,
    // which a screen reader reads as a nameless dialog holding a dialog.
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toHaveAccessibleName("Create Project API Key");
    await dialog.getByRole("textbox", { name: "Name" }).fill("GitHub Actions");
    await dialog.getByRole("button", { name: "Create API key" }).click();

    const createdDialog = page.getByRole("dialog", {
      name: "Project API Key Created",
    });
    await expect(createdDialog.getByText(/^argos_[a-z1-9]{34}$/)).toBeVisible();
    await createdDialog.getByRole("button", { name: "Close" }).click();
    await expect(createdDialog).toBeHidden();

    const row = page.getByRole("row").filter({ hasText: "GitHub Actions" });
    await expect(row).toBeVisible();

    await previousRow
      .getByRole("button", { name: "Default token options" })
      .click();
    await page.getByRole("option", { name: "Revoke" }).click();
    const revokeDialog = page.getByRole("alertdialog", {
      name: "Revoke Project API Key",
    });
    await revokeDialog.getByRole("button", { name: "Revoke" }).click();
    await expect(previousRow).toBeHidden();
    await expect(row).toBeVisible();
  },
);
