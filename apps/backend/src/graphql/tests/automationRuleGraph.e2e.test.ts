import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, describe, expect } from "vitest";

import type {
  Account,
  DiscordWebhook,
  MsTeamsWebhook,
  Project,
  User,
} from "@/database/models";
import { AutomationRule } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";

import { apolloServer, createApolloMiddleware } from "../apollo";
import { expectNoGraphQLError } from "../testing";
import { createApolloServerApp } from "./util";

const CreateAutomationRuleMutation = `
  mutation CreateAutomationRule($input: CreateAutomationRuleInput!) {
    createAutomationRule(input: $input) {
      id
      graph
    }
  }
`;

const test = base.extend<{
  owner: { user: User; account: Account };
  project: Project;
  teams: MsTeamsWebhook;
  discord: DiscordWebhook;
}>({
  owner: async ({}, use) => {
    await setupDatabase();
    const account = await factory.UserAccount.create();
    const { user } = await account.$fetchGraph("user");
    invariant(user, "A user account has a user");
    await use({ user, account });
  },
  project: async ({ owner }, use) => {
    const teamAccount = await factory.TeamAccount.create();
    invariant(teamAccount.teamId, "A team account has a team");
    await factory.TeamUser.create({
      teamId: teamAccount.teamId,
      userId: owner.user.id,
      userLevel: "owner",
    });
    await use(await factory.Project.create({ accountId: teamAccount.id }));
  },
  teams: async ({ project }, use) => {
    await use(
      await factory.MsTeamsWebhook.create({ accountId: project.accountId }),
    );
  },
  discord: async ({ project }, use) => {
    await use(
      await factory.DiscordWebhook.create({ accountId: project.accountId }),
    );
  },
});

function getBranchGraph(input: { teams: string; discord: string }) {
  return {
    version: 1,
    trigger: {
      events: ["build.completed"],
      when: { match: "any", conditions: [] },
    },
    steps: [
      {
        id: "branch",
        type: "branch",
        paths: [
          {
            id: "changes",
            name: "Changes",
            when: {
              match: "all",
              conditions: [
                { type: "build-conclusion", value: "changes-detected" },
              ],
            },
            steps: [
              {
                id: "teams",
                type: "action",
                action: {
                  type: "sendMsTeamsMessage",
                  payload: { webhookId: input.teams },
                },
              },
            ],
          },
        ],
        otherwise: {
          id: "otherwise",
          steps: [
            {
              id: "discord",
              type: "action",
              action: {
                type: "sendDiscordMessage",
                payload: { webhookId: input.discord },
              },
            },
          ],
        },
      },
    ],
  };
}

async function createRule(
  owner: { user: User; account: Account },
  input: Record<string, unknown>,
) {
  const app = await createApolloServerApp(
    apolloServer,
    createApolloMiddleware,
    owner,
  );
  return request(app)
    .post("/graphql")
    .send({ query: CreateAutomationRuleMutation, variables: { input } });
}

describe("GraphQL automation rule graph", () => {
  test("stores a graph that branches and reads it back as sent", async ({
    owner,
    project,
    teams,
    discord,
  }) => {
    const graph = getBranchGraph({ teams: teams.id, discord: discord.id });
    const res = await createRule(owner, {
      projectId: project.id,
      name: "Branched",
      graph,
    });

    expectNoGraphQLError(res);
    expect(res.body.data.createAutomationRule.graph).toEqual(graph);

    const rule = await AutomationRule.query()
      .findById(res.body.data.createAutomationRule.id)
      .throwIfNotFound();
    const [branch] = rule.graph.steps;
    invariant(branch?.type === "branch", "The rule starts with a branch");
    expect(branch.paths[0]?.steps[0]).toEqual({
      id: "teams",
      type: "action",
      action: {
        action: "sendMsTeamsMessage",
        actionPayload: { webhookId: teams.id },
      },
    });
    expect(branch.otherwise.steps[0]).toEqual({
      id: "discord",
      type: "action",
      action: {
        action: "sendDiscordMessage",
        actionPayload: { webhookId: discord.id },
      },
    });
  });

  test("rejects a graph without any action", async ({ owner, project }) => {
    const res = await createRule(owner, {
      projectId: project.id,
      name: "Nothing to do",
      graph: {
        version: 1,
        trigger: {
          events: ["build.completed"],
          when: { match: "all", conditions: [] },
        },
        steps: [],
      },
    });

    expect(res.body.errors?.[0]).toMatchObject({
      message: "Add at least one action",
      extensions: { code: "BAD_USER_INPUT", field: "graph.steps" },
    });
  });
});

const ProjectAutomationRulesQuery = `
  query ProjectAutomationRules($accountSlug: String!, $projectName: String!) {
    project(accountSlug: $accountSlug, projectName: $projectName) {
      automationRules {
        edges {
          id
          graph
        }
      }
    }
  }
`;

describe("Project.automationRules", () => {
  async function queryRules(
    viewer: { user: User; account: Account },
    project: Project,
  ) {
    const [account] = await Promise.all([
      project.$relatedQuery("account").throwIfNotFound(),
      project.$query().patch({ private: false }),
      factory.AutomationRule.create({ projectId: project.id }),
    ]);
    const app = await createApolloServerApp(
      apolloServer,
      createApolloMiddleware,
      viewer,
    );
    return request(app)
      .post("/graphql")
      .send({
        query: ProjectAutomationRulesQuery,
        variables: { accountSlug: account.slug, projectName: project.name },
      });
  }

  async function createViewer() {
    const account = await factory.UserAccount.create();
    const { user } = await account.$fetchGraph("user");
    invariant(user, "A user account has a user");
    return { user, account };
  }

  test("lists the rules to an administrator", async ({ owner, project }) => {
    const res = await queryRules(owner, project);
    expectNoGraphQLError(res);
    expect(res.body.data.project.automationRules.edges).toHaveLength(1);
  });

  test("hides them from a signed-in visitor of a public project", async ({
    project,
  }) => {
    const res = await queryRules(await createViewer(), project);
    expectNoGraphQLError(res);
    expect(res.body.data.project).toEqual({ automationRules: null });
  });

  test("hides them from a contributor who can view the project", async ({
    project,
  }) => {
    const viewer = await createViewer();
    const account = await project.$relatedQuery("account").throwIfNotFound();
    invariant(account.teamId, "The project belongs to a team");
    await Promise.all([
      factory.TeamUser.create({
        teamId: account.teamId,
        userId: viewer.user.id,
        userLevel: "contributor",
      }),
      factory.ProjectUser.create({
        projectId: project.id,
        userId: viewer.user.id,
        userLevel: "viewer",
      }),
    ]);
    const res = await queryRules(viewer, project);
    expectNoGraphQLError(res);
    expect(res.body.data.project).toEqual({ automationRules: null });
  });
});
