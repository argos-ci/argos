import {
  AutomationActionInputSchema,
  type AutomationActionInput,
} from "@argos/schemas/automation-action";
import { AutomationEventSchema } from "@argos/schemas/automation-event";
import { assertNever } from "@argos/util/assertNever";
import gqlTag from "graphql-tag";
import { z } from "zod";

import { testAutomation } from "@/automation";
import { AutomationActionRun, BuildReview, Project } from "@/database/models";
import {
  createAutomationRule,
  deactivateAutomationRule,
  getAutomationGraphInput,
  getAutomationRuleForAdmin,
  resolveAutomationActions,
  updateAutomationRule,
} from "@/database/services/automation-rule";

import {
  IAutomationRunStatus,
  IResolvers,
  type IAutomationActionInput,
} from "../__generated__/resolver-types";
import {
  badUserInput,
  forbidden,
  notFound,
  toGraphQLError,
  unauthenticated,
} from "../util";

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
    status: String!
    completedAt: DateTime
    failureReason: String
  }

  enum AutomationRunStatus {
    running
    success
    failed
  }

  type AutomationRun implements Node {
    id: ID!
    createdAt: DateTime!
    updatedAt: DateTime!
    buildId: String
    event: String!
    actionRuns: [AutomationActionRun!]!
    status: AutomationRunStatus!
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
    actionRuns: [AutomationActionRun!]!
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
    "Deactivate automation"
    deactivateAutomationRule(id: String!): AutomationRule!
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

function getAutomationActionRunStatus(
  AutomationActionRun: AutomationActionRun,
) {
  if (AutomationActionRun.jobStatus === "complete") {
    if (!AutomationActionRun.conclusion) {
      throw new Error(
        "AutomationActionRun conclusion is missing, this should not happen.",
      );
    }

    return AutomationActionRun.conclusion;
  }

  return AutomationActionRun.jobStatus;
}

function getAutomationRunStatus(
  actionRuns: AutomationActionRun[],
): IAutomationRunStatus {
  const statuses = actionRuns.map(getAutomationActionRunStatus);

  if (
    statuses.some((status) => status === "pending" || status === "progress")
  ) {
    return IAutomationRunStatus.Running;
  }

  if (
    statuses.some(
      (status) =>
        status === "aborted" || status === "error" || status === "failed",
    )
  ) {
    return IAutomationRunStatus.Failed;
  }

  if (statuses.every((status) => status === "success")) {
    return IAutomationRunStatus.Success;
  }

  throw new Error("Unknown status for automation run");
}

export const resolvers: IResolvers = {
  AutomationActionRun: {
    actionName: (automationActionRun) => {
      return automationActionRun.action;
    },
    status: (automationActionRun) => {
      return getAutomationActionRunStatus(automationActionRun);
    },
  },
  AutomationRun: {
    actionRuns: async (automationRun, _args, ctx) => {
      return ctx.loaders.AutomationRunActionRuns.load(automationRun.id);
    },
    status: async (automationRun, _args, ctx) => {
      const actionRuns = await ctx.loaders.AutomationRunActionRuns.load(
        automationRun.id,
      );
      return getAutomationRunStatus(actionRuns);
    },
  },
  AutomationRule: {
    on: (automationRule) => automationRule.graph.trigger.events,
    graph: (automationRule, _args, ctx) =>
      getAutomationGraphInput(automationRule.graph, (slackId) =>
        ctx.loaders.SlackChannelBySlackId.load(slackId),
      ),
    lastAutomationRun: async (automationRule, _args, ctx) => {
      return ctx.loaders.LatestAutomationRun.load(automationRule.id);
    },
    actionRuns: async (automationRule) => {
      return AutomationActionRun.query()
        .joinRelated("automationRun.automationRule")
        .where("automationRun.automationRuleId", automationRule.id)
        .limit(20)
        .orderBy("createdAt", "desc");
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
    testAutomation: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }

      const { projectId } = args.input;

      const project = await Project.queryNotDeleted().findById(projectId);

      if (!project) {
        throw notFound("Project not found.");
      }

      const permissions = await project.$getPermissions(auth);

      if (!permissions.includes("admin")) {
        throw forbidden();
      }

      const automationEvent = AutomationEventSchema.parse(args.input.event);
      // Shared with the REST API — same target resolution and scoping.
      const actions = await resolveAutomationActions({
        project,
        input: parseAutomationActions(args.input.actions),
      });

      switch (automationEvent) {
        case "build.completed": {
          const lastBuild = await project
            .$relatedQuery("builds")
            .withGraphFetched("compareScreenshotBucket")
            .orderBy("id", "desc")
            .first();

          if (!lastBuild) {
            throw notFound(
              "The project must have at least one build to test this automation.",
            );
          }

          await testAutomation({
            actions,
            message: {
              event: automationEvent,
              payload: {
                build: lastBuild,
                compareScreenshotBucket: lastBuild.compareScreenshotBucket,
              },
            },
          });
          return true;
        }
        case "build.reviewed": {
          const lastBuildReview = await BuildReview.query()
            .joinRelated("build")
            .withGraphFetched("build.compareScreenshotBucket")
            .where("build.projectId", project.id)
            // A pending review is an unsubmitted draft: the event never fires
            // for it, and the message actions cannot render one.
            .whereNot("build_reviews.state", "pending")
            .orderBy("build_reviews.createdAt", "desc")
            .first();

          if (!lastBuildReview) {
            throw notFound(
              "The project must have at least one build review to test this automation.",
            );
          }

          await testAutomation({
            actions,
            message: {
              event: automationEvent,
              payload: {
                build: lastBuildReview.build,
                compareScreenshotBucket:
                  lastBuildReview.build.compareScreenshotBucket,
                buildReview: lastBuildReview,
              },
            },
          });
          return true;
        }
        default:
          assertNever(automationEvent, `Unknown event: ${automationEvent}`);
      }
    },
  },
};
