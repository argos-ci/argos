import {
  AutomationEvents,
  type AutomationEvent,
} from "@argos/schemas/automation-event";
import { invariant } from "@argos/util/invariant";

import { createEmptyGraph, createStep, type EditorGraph } from "./graph";
import { createSchedule } from "./schedule";

/**
 * A rule to start from: its trigger and steps are set, and what only the
 * person knows, such as a channel or recipients, is left to pick.
 */
export type AutomationRecipe = {
  /** In the new rule page's URL: `?recipe=…`. */
  id: string;
  /** The recipe's name, and the rule's until renamed. */
  name: string;
  description: string;
  createGraph: () => EditorGraph;
};

function createTrigger(
  events: AutomationEvent[],
  conditions: EditorGraph["trigger"]["when"]["conditions"] = [],
): EditorGraph["trigger"] {
  return { events, when: { match: "all", conditions } };
}

const CHANGES_DETECTED = [
  { type: "build-conclusion", value: "changes-detected" },
] satisfies EditorGraph["trigger"]["when"]["conditions"];

export const AUTOMATION_RECIPES = [
  {
    id: "slack-review",
    name: "Post in Slack when a build needs review",
    description: "A build completes with changes detected.",
    createGraph: () => ({
      ...createEmptyGraph(),
      trigger: createTrigger(
        [AutomationEvents.BuildCompleted],
        CHANGES_DETECTED,
      ),
      steps: [createStep("sendSlackMessage")],
    }),
  },
  {
    id: "review-reminder",
    name: "Remind reviewers after a day",
    description: "A build with changes waits a day without a review.",
    createGraph: () => {
      const wait = createStep("waitForReview");
      invariant(
        wait.type === "waitForReview",
        "A Wait for review was created as another step",
      );
      return {
        ...createEmptyGraph(),
        trigger: createTrigger(
          [AutomationEvents.BuildCompleted],
          CHANGES_DETECTED,
        ),
        steps: [
          {
            ...wait,
            timeoutMinutes: 24 * 60,
            timedOut: {
              ...wait.timedOut,
              steps: [createStep("sendSlackMessage")],
            },
          },
        ],
      };
    },
  },
  {
    id: "weekly-summary",
    name: "Weekly activity summary by email",
    description: "Every Monday at 9:00 AM, with the week's activity.",
    createGraph: () => ({
      ...createEmptyGraph(),
      trigger: {
        ...createTrigger([AutomationEvents.Schedule]),
        schedule: createSchedule(),
      },
      steps: [createStep("sendEmail")],
    }),
  },
  {
    id: "test-regressed",
    name: "Alert when a visual test regresses",
    description: "A visual test marked as resolved changes again.",
    createGraph: () => ({
      ...createEmptyGraph(),
      trigger: createTrigger([AutomationEvents.TestRegressed]),
      steps: [createStep("sendSlackMessage")],
    }),
  },
] as const satisfies readonly AutomationRecipe[];

export type AutomationRecipeId = (typeof AUTOMATION_RECIPES)[number]["id"];

export function getAutomationRecipe(id: string | null) {
  return AUTOMATION_RECIPES.find((recipe) => recipe.id === id) ?? null;
}
