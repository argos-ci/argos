import { expect } from "@playwright/test";

import {
  AutomationActionRun,
  AutomationEmailSubscription,
  AutomationRule,
  AutomationRun,
  DiscordWebhook,
  Webhook,
} from "../apps/backend/src/database/models";
import { loggedTest } from "./logged-test";
import { ensureTeamOwner, screenshot } from "./util";

loggedTest.beforeEach(async ({ auth, team }) => {
  await ensureTeamOwner({ team: team.team, user: auth.user });
});

function createDiscordWebhook(accountId: string) {
  return DiscordWebhook.query().insertAndFetch({
    accountId,
    name: "releases",
    url: "https://discord.com/api/webhooks/100000000000000000/token",
    connectedAt: new Date().toISOString(),
  });
}

loggedTest("automations", async ({ page, team, project }) => {
  const discord = await createDiscordWebhook(team.account.id);
  const rule = await AutomationRule.query().insert({
    active: true,
    name: "Notify visual changes",
    projectId: project.id,
    graph: {
      version: 1,
      trigger: {
        events: ["build.completed"],
        when: { match: "all", conditions: [] },
      },
      steps: [
        {
          id: "slack",
          type: "action",
          action: {
            action: "sendSlackMessage",
            actionPayload: { channelId: "CARGOSVISUAL" },
          },
        },
        {
          id: "branch",
          type: "branch",
          paths: [
            {
              id: "release",
              name: "Release branches",
              when: {
                match: "all",
                conditions: [
                  { glob: { type: "build-branch", value: "release/*" } },
                ],
              },
              steps: [
                {
                  id: "discord",
                  type: "action",
                  action: {
                    action: "sendDiscordMessage",
                    actionPayload: { webhookId: discord.id },
                  },
                },
              ],
            },
          ],
          otherwise: { id: "otherwise", steps: [] },
        },
      ],
    },
  });

  await page.goto(`/${team.account.slug}/${project.name}/automations`);
  await expect(
    page.getByRole("heading", { name: "Automations", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Notify visual changes/ }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Deployments" })).toBeVisible();
  await screenshot(page, "project-automations");

  // The whole row opens the rule, but its menu opens instead of following it.
  const listURL = page.url();
  await page.locator("button:has(.lucide-ellipsis-vertical)").click();
  await expect(page.getByRole("option", { name: "Delete" })).toBeVisible();
  expect(page.url()).toBe(listURL);

  // A run that took Otherwise, where the Slack post failed. Recorded after
  // the list's screenshot, which shows the last run.
  const run = await AutomationRun.query().insert({
    automationRuleId: rule.id,
    event: "build.completed",
    visitedNodeIds: ["slack", "branch", "otherwise"],
  });
  await AutomationActionRun.query().insert({
    automationRunId: run.id,
    stepId: "slack",
    action: "sendSlackMessage",
    actionPayload: { channelId: "CARGOSVISUAL" },
    jobStatus: "complete",
    conclusion: "failed",
    failureReason: "channel_not_found",
    processedAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
  });

  await page.getByRole("option", { name: /Edit|View/ }).click();
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Release branches/ }),
  ).toBeVisible();
  await screenshot(page, "project-automation-edit");

  await page.getByRole("button", { name: "Show a run" }).click();
  await page.getByRole("option", { name: /Build Completed/ }).click();
  await expect(page.getByText("Took Otherwise")).toBeVisible();
  await page.getByRole("button", { name: "Stop showing this run" }).click();
  await expect(page.getByText("Took Otherwise")).toBeHidden();

  // The run history opens the same run on the canvas.
  await page.getByRole("button", { name: "Show on canvas" }).click();
  await expect(page.getByText("Took Otherwise")).toBeVisible();
  await page.getByRole("button", { name: /^Action: Post in Slack/ }).click();
  await expect(
    page.locator("aside").getByText("channel_not_found"),
  ).toBeVisible();
  await screenshot(page, "project-automation-run");
});

loggedTest("editing an automation", async ({ page, team, project }) => {
  const discord = await createDiscordWebhook(team.account.id);
  const rule = await AutomationRule.query().insert({
    active: true,
    name: "Notify releases",
    projectId: project.id,
    graph: {
      version: 1,
      trigger: {
        events: ["build.completed"],
        when: { match: "all", conditions: [] },
      },
      steps: [
        {
          id: "discord",
          type: "action",
          action: {
            action: "sendDiscordMessage",
            actionPayload: { webhookId: discord.id },
          },
        },
      ],
    },
  });
  await page.goto(
    `/${team.account.slug}/${project.name}/automations/${rule.id}`,
  );
  await page.getByLabel("Name").first().fill("Notify releases later");
  await page.getByRole("button", { name: "Add a step" }).last().click();
  await page.getByRole("option", { name: "Delay" }).click();
  await page.getByRole("spinbutton", { name: "Duration" }).fill("2");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Automation saved")).toBeVisible();

  await page.getByRole("link", { name: /Notify releases later/ }).click();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Notify releases later" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Wait: Delay/ }),
  ).toHaveAccessibleDescription("2 hours");
});

loggedTest("new automation", async ({ page, team, project }) => {
  await createDiscordWebhook(team.account.id);
  await page.goto(`/${team.account.slug}/${project.name}/automations/new`);
  await expect(page.getByRole("tab", { name: "Deployments" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "New automation" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Build Completed/ }),
  ).toBeVisible();
  await screenshot(page, "project-automation-new");

  await page.getByLabel("Name").first().fill("Release notifications");
  await page.getByRole("button", { name: "Add a step" }).click();
  await page.getByRole("option", { name: "Post in Discord" }).click();
  await page.getByRole("combobox").click();
  await page.getByRole("option", { name: "releases" }).click();

  await page.getByRole("button", { name: "Add a step" }).last().click();
  await page.getByRole("option", { name: "Branch" }).click();
  await page.getByRole("button", { name: "Path 1" }).first().click();
  await page.getByLabel("Name").last().fill("Release branches");
  // A path needs a condition, or it would take every build.
  await page.getByRole("combobox").filter({ hasText: "Add condition" }).click();
  await page.getByRole("option", { name: "Build branch" }).click();
  await page.getByRole("textbox", { name: "Branch" }).fill("release/*");

  await page.getByRole("button", { name: "Create rule" }).click();
  // Created, the rule opens on its page.
  await expect(page.getByText("Automation created")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Release notifications" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Release branches/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Post in Discord/ }),
  ).toBeVisible();
});

loggedTest(
  "automation waiting for a review",
  async ({ page, team, project }) => {
    await createDiscordWebhook(team.account.id);
    await page.goto(`/${team.account.slug}/${project.name}/automations/new`);
    await page.getByLabel("Name").first().fill("Review reminder");
    await page.getByRole("button", { name: "Add a step" }).click();
    await page.getByRole("option", { name: "Wait for review" }).click();
    await page.getByRole("spinbutton", { name: "Timeout" }).fill("2");

    // The last "+" is the one of Timed out, the last path.
    await page.getByRole("button", { name: "Add a step" }).last().click();
    await page.getByRole("option", { name: "Post in Discord" }).click();
    await page.getByRole("combobox").last().click();
    await page.getByRole("option", { name: "releases" }).click();

    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(
      page.getByRole("heading", { name: "Review reminder" }),
    ).toBeVisible();
    await expect(page.getByText("At most 2 days")).toBeVisible();
    await expect(page.getByText("Timed out")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Post in Discord/ }),
    ).toBeVisible();
  },
);

loggedTest("automation on a schedule", async ({ page, team, project }) => {
  await createDiscordWebhook(team.account.id);
  await page.goto(`/${team.account.slug}/${project.name}/automations/new`);
  await page.getByLabel("Name").first().fill("Weekly summary");
  await page.getByRole("radio", { name: "On a schedule" }).click();
  await page.getByRole("combobox", { name: "At", exact: true }).click();
  await page.getByRole("option", { name: "4:30 PM" }).click();

  await page.getByRole("button", { name: "Add a step" }).click();
  // A summary has no build: nothing to branch on or to review.
  await expect(page.getByRole("option", { name: "Branch" })).toBeDisabled();
  await expect(
    page.getByRole("option", { name: "Request a review" }),
  ).toBeDisabled();
  await page.getByRole("option", { name: "Post in Discord" }).click();
  await page.getByRole("combobox").last().click();
  await page.getByRole("option", { name: "releases" }).click();

  await page.getByRole("button", { name: "Create rule" }).click();
  await expect(
    page.getByRole("heading", { name: "Weekly summary" }),
  ).toBeVisible();
  await expect(page.getByText("Mondays at 4:30 PM")).toBeVisible();
});

loggedTest(
  "automation on a test regressing",
  async ({ page, team, project }) => {
    await createDiscordWebhook(team.account.id);
    await page.goto(`/${team.account.slug}/${project.name}/automations/new`);
    await page.getByLabel("Name").first().fill("Checkout regressions");
    await page.getByRole("checkbox", { name: "Build Completed" }).uncheck();
    await page.getByRole("checkbox", { name: "Test Regressed" }).check();
    await page
      .getByRole("combobox")
      .filter({ hasText: "Add condition" })
      .click();
    await page.getByRole("option", { name: "Test name" }).click();
    await page.getByRole("textbox", { name: "Test name" }).fill("checkout/*");

    await page.getByRole("button", { name: "Add a step" }).click();
    // An email is about a build to look at: a regression has none.
    await expect(
      page.getByRole("option", { name: "Send an email" }),
    ).toBeDisabled();
    await page.getByRole("option", { name: "Post in Discord" }).click();
    await page.getByRole("combobox").last().click();
    await page.getByRole("option", { name: "releases" }).click();

    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(
      page.getByRole("heading", { name: "Checkout regressions" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Test Regressed/ }),
    ).toBeVisible();
    await expect(page.getByText("checkout/*")).toBeVisible();
  },
);

loggedTest(
  "automation requesting a review",
  async ({ page, team, project }) => {
    await page.goto(`/${team.account.slug}/${project.name}/automations/new`);
    await page.getByLabel("Name").first().fill("Ask for a review");
    await page.getByRole("button", { name: "Add a step" }).click();
    await page.getByRole("option", { name: "Request a review" }).click();
    await page
      .getByRole("group", { name: "Reviewers" })
      .getByRole("checkbox")
      .first()
      .check();

    await page.getByRole("button", { name: "Create rule" }).click();
    await expect(
      page.getByRole("heading", { name: "Ask for a review" }),
    ).toBeVisible();
    await page.getByRole("button", { name: /Request a review/ }).click();
    await expect(
      page.getByRole("group", { name: "Reviewers" }).getByRole("checkbox", {
        checked: true,
      }),
    ).toHaveCount(1);
  },
);

loggedTest("automation sending an email", async ({ page, team, project }) => {
  await page.goto(`/${team.account.slug}/${project.name}/automations/new`);
  await page.getByLabel("Name").first().fill("Email design");
  await page.getByRole("button", { name: "Add a step" }).click();
  await page.getByRole("option", { name: "Send an email" }).click();
  await page
    .getByRole("group", { name: "Recipients" })
    .getByRole("checkbox")
    .first()
    .check();
  await page.getByLabel("Other addresses").fill("design@agency.dev");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Asked when you save")).toBeVisible();
  await page.getByLabel("Note").fill("Check the header on mobile.");

  await page.getByRole("button", { name: "Create rule" }).click();
  await expect(
    page.getByRole("heading", { name: "Email design" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Send an email/ }).click();
  await expect(
    page.getByRole("group", { name: "Recipients" }).getByRole("checkbox", {
      checked: true,
    }),
  ).toHaveCount(1);
  // Saving the rule sent the address its confirmation email.
  await expect(
    page.getByRole("list", { name: "Other addresses" }).getByRole("listitem"),
  ).toHaveText([/design@agency\.dev\s*Waiting for confirmation/]);
  await expect(page.getByLabel("Note")).toHaveValue(
    "Check the header on mobile.",
  );
});

loggedTest(
  "confirming automation emails from a link",
  async ({ page, team, project }) => {
    const subscription = await AutomationEmailSubscription.query().insert({
      projectId: project.id,
      email: "design@agency.dev",
      secret: AutomationEmailSubscription.generateSecret(),
      jobStatus: "complete",
    });
    await page.goto(`/~/automation-emails/${subscription.secret}`);
    await expect(
      page.getByRole("heading", { name: "Confirm automation emails" }),
    ).toBeVisible();
    await screenshot(page, "automation-email-confirm");

    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(
      page.getByRole("heading", {
        name: `Automation emails from ${team.account.slug}/${project.name}`,
      }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Unsubscribe" }).click();
    await expect(
      page.getByRole("heading", { name: "Unsubscribed" }),
    ).toBeVisible();
    const updated = await subscription.$query();
    expect(updated.status).toBe("unsubscribed");
  },
);

loggedTest("automation calling a webhook", async ({ page, team, project }) => {
  await Webhook.query().insert({
    accountId: team.account.id,
    url: "https://hooks.example.com/argos",
    secret: "whsec_c2VjcmV0",
    events: [],
    allProjects: true,
  });
  await page.goto(`/${team.account.slug}/${project.name}/automations/new`);
  await page.getByLabel("Name").first().fill("Notify our deploy bot");
  await page.getByRole("button", { name: "Add a step" }).click();
  await page.getByRole("option", { name: "Call a webhook" }).click();
  await page.getByRole("combobox").click();
  await page
    .getByRole("option", { name: /hooks\.example\.com\/argos/ })
    .click();

  await page.getByRole("button", { name: "Create rule" }).click();
  await expect(
    page.getByRole("heading", { name: "Notify our deploy bot" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Call a webhook/ }).click();
  await expect(page.getByRole("combobox")).toHaveText(
    /hooks\.example\.com\/argos/,
  );
});
