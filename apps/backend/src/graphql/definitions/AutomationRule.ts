import {
  AutomationActionInputSchema,
  getActionEventsIssue,
  type AutomationActionInput,
} from "@argos/schemas/automation-action";
import { AutomationEventSchema } from "@argos/schemas/automation-event";
import { assertNever } from "@argos/util/assertNever";
import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";
import gqlTag from "graphql-tag";
import { z } from "zod";

import { checkIsTestableAction, testAutomation } from "@/automation";
import { getTestRegressedPayload } from "@/automation/actions/message";
import { TEST_SUMMARY_DAYS } from "@/automation/actions/summary";
import {
  checkIsActivitySummaryEmpty,
  getActivitySummary,
} from "@/automation/summary";
import {
  AutomationActionRun,
  AutomationRun,
  BuildReview,
  Project,
  TestResolution,
} from "@/database/models";
import {
  createAutomationRule,
  deactivateAutomationRule,
  getAutomationGraphInput,
  getAutomationRuleForAdmin,
  resolveAutomationActions,
  updateAutomationRule,
} from "@/database/services/automation-rule";

import {
  IAutomationActionRunStatus,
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
  actionRun: AutomationActionRun,
): IAutomationActionRunStatus {
  switch (actionRun.jobStatus) {
    case "complete":
      invariant(
        actionRun.conclusion,
        "A completed automation action run has no conclusion",
      );
      return actionRun.conclusion === "success"
        ? IAutomationActionRunStatus.Success
        : IAutomationActionRunStatus.Failed;
    case "pending":
      return IAutomationActionRunStatus.Pending;
    case "progress":
      return IAutomationActionRunStatus.Progress;
    case "error":
      return IAutomationActionRunStatus.Error;
    case "aborted":
      return IAutomationActionRunStatus.Aborted;
    default:
      assertNever(actionRun.jobStatus);
  }
}

/**
 * A run's actions say how it went; a wait says it isn't over, or ended early,
 * and a scheduled run with no activity sent nothing. A failed action outweighs
 * them all.
 */
function getAutomationRunStatus(
  automationRun: AutomationRun,
  actionRuns: AutomationActionRun[],
): IAutomationRunStatus {
  const statuses = actionRuns.map(getAutomationActionRunStatus);

  if (
    statuses.some(
      (status) =>
        status === IAutomationActionRunStatus.Pending ||
        status === IAutomationActionRunStatus.Progress,
    )
  ) {
    return IAutomationRunStatus.Running;
  }

  if (
    !statuses.every((status) => status === IAutomationActionRunStatus.Success)
  ) {
    return IAutomationRunStatus.Failed;
  }

  if (automationRun.waitUntil) {
    return IAutomationRunStatus.Waiting;
  }
  if (automationRun.cancelReason) {
    return IAutomationRunStatus.Cancelled;
  }
  if (
    automationRun.summary &&
    checkIsActivitySummaryEmpty(automationRun.summary)
  ) {
    return IAutomationRunStatus.Skipped;
  }
  return IAutomationRunStatus.Success;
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
      if (!actions.every(checkIsTestableAction)) {
        throw badUserInput("This action can't be sent as a test.", {
          field: "actions",
        });
      }
      const eventIssue = actions
        .map((action) => getActionEventsIssue(action.action, [automationEvent]))
        .find((issue) => issue !== null);
      if (eventIssue) {
        throw badUserInput(eventIssue, { field: "actions" });
      }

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
        case "test.regressed": {
          const testResolution = await TestResolution.query()
            .withGraphFetched("[test, regressedBuild.compareScreenshotBucket]")
            .where({ projectId: project.id, status: "regressed" })
            .orderBy("regressedAt", "desc")
            .first();
          const build = testResolution?.regressedBuild;
          if (!testResolution || !build) {
            throw notFound(
              "A test of the project must have regressed to test this automation.",
            );
          }

          await testAutomation({
            actions,
            message: {
              event: automationEvent,
              payload: await getTestRegressedPayload({ build, testResolution }),
            },
          });
          return true;
        }
        case "schedule": {
          const to = new Date();
          const [projectWithAccount, summary] = await Promise.all([
            project.$fetchGraph("account"),
            getActivitySummary({
              project,
              from: addDays(to, -TEST_SUMMARY_DAYS),
              to,
              timeZone: "UTC",
            }),
          ]);
          await testAutomation({
            actions,
            message: {
              event: automationEvent,
              payload: { project: projectWithAccount, summary },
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
