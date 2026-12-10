import { assertNever } from "@argos/util/assertNever";

import type { EventMessage } from "@/api/schema/primitives/event";
import { trySendProjectEvent } from "@/event/send";

import { testAutomationAction } from "./actions";
import { type AutomationActionTypeDef } from "./actions/schema";
import { job } from "./job";
import { triggerAutomation } from "./triggerAutomation";
import {
  type AutomationMessage,
  type BuildAutomationMessage,
} from "./types/events";
import {
  cancelReplacedAutomationRunWaits,
  resumeAutomationRunsOnReview,
} from "./wait";

export { checkIsTestableAction } from "./actions";

/** The project event an automation message records. */
export function getProjectEventMessage(
  message: BuildAutomationMessage,
): EventMessage {
  switch (message.event) {
    case "build.completed":
      return { name: message.event, build: message.payload.build };
    case "build.reviewed":
      return {
        name: message.event,
        build: message.payload.build,
        buildReview: message.payload.buildReview,
      };
    case "test.regressed":
      return {
        name: message.event,
        build: message.payload.build,
        test: message.payload.test,
        resolution: message.payload.testResolution,
        changeRate: message.payload.changeRate,
      };
    default:
      return assertNever(message);
  }
}

/**
 * Record a build event, which the webhooks subscribed to it receive, then run
 * the project's automation rules on it. Recorded first: a rule calling a
 * webhook sends that event. Runs waiting on the build go on or stop too.
 */
export async function sendBuildEvent(args: {
  projectId: string;
  message: BuildAutomationMessage;
}): Promise<void> {
  const { message } = args;
  const projectEvent = await trySendProjectEvent(
    getProjectEventMessage(message),
  );
  const actionRuns = await triggerAutomation({
    ...args,
    projectEventId: projectEvent?.id ?? null,
  });
  if (actionRuns.length > 0) {
    await job.push(...actionRuns.map((run) => run.id));
  }
  switch (message.event) {
    case "build.completed":
      await cancelReplacedAutomationRunWaits(message.payload);
      break;
    case "build.reviewed":
      await resumeAutomationRunsOnReview(message.payload);
      break;
    case "test.regressed":
      break;
    default:
      assertNever(message);
  }
}

/**
 * Tests an automation by simulating the event and payload.
 * This is useful for verifying that the action behaves as expected without
 * actually executing it in a live environment.
 */
export async function testAutomation(args: {
  message: AutomationMessage;
  actions: AutomationActionTypeDef[];
}): Promise<void> {
  for (const action of args.actions) {
    await testAutomationAction({ action, message: args.message });
  }
}
