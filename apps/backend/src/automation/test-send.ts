import {
  checkIsTestableActionType,
  getActionEventsIssue,
  type AutomationActionInput,
} from "@argos/schemas/automation-action";
import type { AutomationEvent } from "@argos/schemas/automation-event";
import { assertNever } from "@argos/util/assertNever";
import { addDays } from "@argos/util/date";
import { invariant } from "@argos/util/invariant";

import type { AuthViewer } from "@/auth/payload";
import { BuildReview, TestResolution, type Project } from "@/database/models";
import { resolveAutomationActions } from "@/database/services/automation-rule";
import { assertProjectAdmin } from "@/database/services/project";
import { boom } from "@/util/error";

import { testAutomationAction } from "./actions";
import { getTestRegressedPayload } from "./actions/message";
import { TEST_SUMMARY_DAYS } from "./actions/summary";
import { AutomationActionFailureError } from "./automationActionError";
import { getActivitySummary } from "./summary";
import type { AutomationMessage } from "./types/events";

/**
 * What a test sends: the project's latest event of the kind, since a test has
 * none of its own. A 409 when the project has none yet.
 */
async function getAutomationTestMessage(
  project: Project,
  event: AutomationEvent,
): Promise<AutomationMessage> {
  switch (event) {
    case "build.completed": {
      const build = await project
        .$relatedQuery("builds")
        .withGraphFetched("compareScreenshotBucket")
        .orderBy("id", "desc")
        .first();
      if (!build) {
        throw boom(
          409,
          "This project has no build yet. Test this automation once CI uploads one.",
        );
      }
      return {
        event,
        payload: {
          build,
          compareScreenshotBucket: build.compareScreenshotBucket,
        },
      };
    }
    case "build.reviewed": {
      const buildReview = await BuildReview.query()
        .joinRelated("build")
        .withGraphFetched("build.compareScreenshotBucket")
        .where("build.projectId", project.id)
        // A pending review is an unsubmitted draft: the event never fires for
        // it, and the message actions cannot render one.
        .whereNot("build_reviews.state", "pending")
        .orderBy("build_reviews.createdAt", "desc")
        .first();
      if (!buildReview) {
        throw boom(
          409,
          "No build of this project is reviewed yet. Test this automation once one is.",
        );
      }
      return {
        event,
        payload: {
          build: buildReview.build,
          compareScreenshotBucket: buildReview.build.compareScreenshotBucket,
          buildReview,
        },
      };
    }
    case "test.regressed": {
      const testResolution = await TestResolution.query()
        .withGraphFetched("[test, regressedBuild.compareScreenshotBucket]")
        .where({ projectId: project.id, status: "regressed" })
        .orderBy("regressedAt", "desc")
        .first();
      const build = testResolution?.regressedBuild;
      if (!testResolution || !build) {
        throw boom(
          409,
          "No test of this project has regressed yet. Test this automation once one does.",
        );
      }
      return {
        event,
        payload: await getTestRegressedPayload({ build, testResolution }),
      };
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
      return { event, payload: { project: projectWithAccount, summary } };
    }
    default:
      assertNever(event, `Unknown event: ${event}`);
  }
}

/**
 * Send actions once, as a rule being edited tests them, on the project's
 * latest event of the kind. Returns the message they were sent with.
 */
export async function sendAutomationTest(args: {
  project: Project;
  /** Who tests: an administrator of the project. A test email goes to them only. */
  auth: AuthViewer;
  event: AutomationEvent;
  actions: AutomationActionInput[];
}): Promise<AutomationMessage> {
  const { project, auth, event } = args;
  await assertProjectAdmin({ project, auth });
  if (!args.actions.every((action) => checkIsTestableActionType(action.type))) {
    throw boom(
      400,
      "Only Slack, Microsoft Teams, Discord and email actions can be sent as a test.",
      { field: "actions" },
    );
  }
  const [resolved, testerAccount] = await Promise.all([
    // Resolved like a rule's: the same targets, scoped to the project.
    resolveAutomationActions({ project, input: args.actions }),
    args.actions.some((action) => action.type === "sendEmail")
      ? auth.user.$relatedQuery("account").throwIfNotFound()
      : null,
  ]);
  // The recipients haven't asked for a test, and an address outside the team
  // would get one from a rule it may not have confirmed yet.
  const actions = resolved.map((action) => {
    if (action.action !== "sendEmail") {
      return action;
    }
    invariant(testerAccount, "A test email was sent without a tester account");
    return {
      ...action,
      actionPayload: {
        ...action.actionPayload,
        userIds: [testerAccount.id],
        emails: [],
      },
    };
  });
  const eventIssue = actions
    .map((action) => getActionEventsIssue(action.action, [event]))
    .find((issue) => issue !== null);
  if (eventIssue) {
    throw boom(400, eventIssue, { field: "actions" });
  }
  const message = await getAutomationTestMessage(project, event);
  try {
    for (const action of actions) {
      await testAutomationAction({ action, message });
    }
  } catch (error) {
    // What a run records as its failure reason, such as an archived channel
    // or recipients who all left: the user's to fix.
    if (error instanceof AutomationActionFailureError) {
      throw boom(400, error.message, { field: "actions" });
    }
    throw error;
  }
  return message;
}
