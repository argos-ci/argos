import {
  AutomationActionInputSchema,
  type AutomationActionInput,
} from "@argos/schemas/automation-action";
import { AutomationEventSchema } from "@argos/schemas/automation-event";
import gqlTag from "graphql-tag";
import { z } from "zod";

import {
  getAutomationActionRunStatus,
  getAutomationRunStatus,
} from "@/automation/run-status";
import { sendAutomationTest } from "@/automation/test-send";
import { AutomationRun } from "@/database/models";
import {
  createAutomationRule,
  activateAutomationRule,
  deactivateAutomationRule,
  deleteAutomationRule,
  getAutomationGraphInput,
  getAutomationRuleForAdmin,
  updateAutomationRule,
} from "@/database/services/automation-rule";
import {
  assertProjectAdmin,
  loadProjectById,
} from "@/database/services/project";
import { isValidPgBigInt } from "@/database/util/biginteger";
import { boom } from "@/util/error";

import {
  IResolvers,
  type IAutomationActionInput,
} from "../__generated__/resolver-types";
import { badUserInput, toGraphQLError, unauthenticated } from "../util";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum AutomationActionRunStatus {
    failed
    success
    aborted
    pending
    progress
    error
  }

  type AutomationActionRun implements Node {
    id: ID!
    createdAt: DateTime!
    updatedAt: DateTime!
    actionName: String!
    status: AutomationActionRunStatus!
    completedAt: DateTime
    failureReason: String
    "The graph step it ran. Null for a run from before runs recorded it."
    stepId: String
  }

  enum AutomationRunStatus {
    running
    waiting
    success
    failed
    cancelled
    "A scheduled run with no activity to send"
    skipped
  }

  "Why a run's wait was cancelled"
  enum AutomationRunCancelReason {
    "A newer build of the pull request replaced the run's build"
    replaced
    ruleDeactivated
    "The rule no longer has the step the run waited at"
    stepRemoved
    "The run's build or review was deleted, or its test is no longer regressed"
    sourceGone
  }

  type AutomationRun implements Node {
    id: ID!
    createdAt: DateTime!
    updatedAt: DateTime!
    buildId: String
    build: Build
    event: String!
    actionRuns: [AutomationActionRun!]!
    status: AutomationRunStatus!
    "The steps and branch paths it went through, in order. Null for a run from before runs recorded it."
    visitedNodeIds: [String!]
    "The Delay or Wait for review step it waits at, or was cancelled at"
    waitStepId: String
    "When a waiting run goes on at the latest"
    waitUntil: DateTime
    cancelReason: AutomationRunCancelReason
  }

  type AutomationRule implements Node {
    id: ID!
    createdAt: DateTime!
    updatedAt: DateTime!
    name: String!
    active: Boolean!
    on: [String!]!
    "The trigger and steps, each action as its input names it."
    graph: JSONObject!
    lastAutomationRun: AutomationRun
    "The 20 most recent runs, the latest first."
    runs: [AutomationRun!]!
  }

  type AutomationRuleConnection implements Connection {
    pageInfo: PageInfo!
    edges: [AutomationRule!]!
  }

  input AutomationActionInput {
    type: String!
    payload: JSONObject!
  }

  input CreateAutomationRuleInput {
    projectId: String!
    name: String!
    graph: JSONObject!
  }

  input UpdateAutomationRuleInput {
    id: String!
    name: String!
    graph: JSONObject!
  }

  input TestAutomationRuleInput {
    projectId: String!
    event: String!
    actions: [AutomationActionInput!]!
  }

  extend type Query {
    "Get automation rule by ID"
    automationRule(id: String!): AutomationRule
  }

  extend type Mutation {
    "Create automation"
    createAutomationRule(input: CreateAutomationRuleInput!): AutomationRule!
    "Update automation"
    updateAutomationRule(input: UpdateAutomationRuleInput!): AutomationRule!
    "Pause an automation: it stops running, and its waiting runs are cancelled"
    deactivateAutomationRule(id: String!): AutomationRule!
    "Resume a paused automation"
    activateAutomationRule(id: String!): AutomationRule!
    "Delete an automation. Its waiting runs are cancelled."
    deleteAutomationRule(id: String!): AutomationRule!
    "Test automation rule by sending a test event"
    testAutomation(input: TestAutomationRuleInput!): Boolean!
  }
`;

/**
 * Parse the loosely-typed GraphQL action inputs (`payload` is a `JSONObject`)
 * into the shape the shared service accepts. The REST API declares the same
 * schema in its request body, so both reject the same malformed payloads.
 */
function parseAutomationActions(
  input: readonly IAutomationActionInput[],
): AutomationActionInput[] {
  const parsed = z.array(AutomationActionInputSchema).safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw badUserInput(issue?.message ?? "Invalid automation action.", {
      field: issue ? `actions.${issue.path.join(".")}` : "actions",
    });
  }
  return parsed.data;
}

export const resolvers: IResolvers = {
  AutomationActionRun: {
    actionName: (automationActionRun) => {
      return automationActionRun.action;
    },
    status: (automationActionRun) =>
      getAutomationActionRunStatus(automationActionRun),
  },
  AutomationRun: {
    build: async (automationRun, _args, ctx) => {
      return automationRun.buildId
        ? ctx.loaders.Build.load(automationRun.buildId)
        : null;
    },
    actionRuns: async (automationRun, _args, ctx) => {
      return ctx.loaders.AutomationRunActionRuns.load(automationRun.id);
    },
    status: async (automationRun, _args, ctx) => {
      const actionRuns = await ctx.loaders.AutomationRunActionRuns.load(
        automationRun.id,
      );
      return getAutomationRunStatus(automationRun, actionRuns);
    },
  },
  AutomationRule: {
    on: (automationRule) => automationRule.graph.trigger.events,
    graph: (automationRule, _args, ctx) =>
      getAutomationGraphInput(
        automationRule.graph,
        ctx.loaders.SlackChannelBySlackId,
      ),
    lastAutomationRun: async (automationRule, _args, ctx) => {
      return ctx.loaders.LatestAutomationRun.load(automationRule.id);
    },
    runs: async (automationRule) => {
      return AutomationRun.query()
        .where("automationRuleId", automationRule.id)
        .orderBy("id", "desc")
        .limit(20);
    },
  },
  Query: {
    automationRule: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      try {
        // Shared with the REST API — same admin check.
        return await getAutomationRuleForAdmin({
          id: args.id,
          auth,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
  },
  Mutation: {
    createAutomationRule: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      try {
        // Shared with the REST API — same admin check, same action resolution.
        return await createAutomationRule({
          projectId: args.input.projectId,
          auth,
          input: { name: args.input.name, graph: args.input.graph },
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    updateAutomationRule: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      try {
        return await updateAutomationRule({
          id: args.input.id,
          auth,
          input: { name: args.input.name, graph: args.input.graph },
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    deactivateAutomationRule: async (_root, { id }, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      try {
        return await deactivateAutomationRule({ id, auth });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    activateAutomationRule: async (_root, { id }, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      try {
        return await activateAutomationRule({ id, auth });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    deleteAutomationRule: async (_root, { id }, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      try {
        return await deleteAutomationRule({ id, auth });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
    testAutomation: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      const event = AutomationEventSchema.safeParse(args.input.event);
      if (!event.success) {
        throw badUserInput("Unknown event.", { field: "event" });
      }
      const actions = parseAutomationActions(args.input.actions);
      try {
        // Not found, like a malformed rule id: `loadProjectById` says 400.
        if (!isValidPgBigInt(args.input.projectId)) {
          throw boom(404, "Project not found.");
        }
        const project = await loadProjectById(args.input.projectId);
        await assertProjectAdmin({ project, auth });
        // Shared with the REST API: same targets, same checks, same message.
        await sendAutomationTest({
          project,
          event: event.data,
          actions,
          tester: auth.user,
        });
      } catch (error) {
        throw toGraphQLError(error);
      }
      return true;
    },
  },
};
