import {
  AutomationActionInputSchema,
  MAX_AUTOMATION_EMAIL_ADDRESSES,
  MAX_AUTOMATION_EMAIL_RECIPIENTS,
  MAX_AUTOMATION_REVIEWERS,
} from "@argos/schemas/automation-action";
import { AutomationConditionSchema } from "@argos/schemas/automation-condition";
import { AutomationEventSchema } from "@argos/schemas/automation-event";
import {
  createAutomationGraphSchema,
  MAX_AUTOMATION_BRANCH_DEPTH,
  MAX_AUTOMATION_BRANCH_PATHS,
  MAX_AUTOMATION_STEPS,
  MAX_AUTOMATION_WAIT_MINUTES,
} from "@argos/schemas/automation-graph";

export const AutomationEvent = AutomationEventSchema.meta({
  description: [
    "What runs a rule.",
    "`build.completed`: a build finished comparing its screenshots.",
    "`build.reviewed`: someone submitted a review of a build.",
    "`test.regressed`: a snapshot test marked as fixed changed again.",
    "`schedule`: a time `trigger.schedule` sets, to send a summary of the project's activity.",
  ].join(" "),
  id: "AutomationEvent",
});

export const AutomationCondition = AutomationConditionSchema.meta({
  description: [
    "A condition on the build, its review, or the snapshot test that regressed.",
    "`review-state` and `review-by` need `build.reviewed` as the trigger's only event, and `test-name` needs `test.regressed` as its only event. A `schedule` trigger has no build and takes no condition.",
    "Wrap a condition comparing one value in `{ not: … }` to negate it, or a `build-branch` in `{ glob: … }` to match the branch by pattern.",
  ].join(" "),
  id: "AutomationCondition",
});

export const AutomationActionInput = AutomationActionInputSchema.meta({
  description: [
    "An action: its `type`, and a `payload` naming what it reaches. `getAutomationActionTargets` lists the ids and names to use.",
    "`sendSlackMessage` posts to a channel of the account's Slack workspace, by `slackId` when known, otherwise by `name`.",
    "`sendMsTeamsMessage` and `sendDiscordMessage` post to a channel by the `webhookId` the account registered for it.",
    "`callWebhook` sends the event that ran the rule to one of the account's webhooks covering the project, by its `webhookId`.",
    `\`requestReview\` asks up to ${MAX_AUTOMATION_REVIEWERS} project members to review the build, by \`userIds\`. It runs on \`build.completed\` and \`build.reviewed\` only.`,
    `\`sendEmail\` emails a summary of the build, or on a schedule of the project's activity, to up to ${MAX_AUTOMATION_EMAIL_RECIPIENTS} project members by \`userIds\` and ${MAX_AUTOMATION_EMAIL_ADDRESSES} other addresses in \`emails\`, with an optional \`note\`. Argos asks each new address to confirm, and emails it only once it does. It doesn't run on \`test.regressed\`.`,
  ].join(" "),
  id: "AutomationActionInput",
});

const MAX_WAIT_DAYS = MAX_AUTOMATION_WAIT_MINUTES / (24 * 60);

export const AutomationGraph = createAutomationGraphSchema(
  AutomationActionInput,
  { stepId: "AutomationStep" },
).meta({
  description: [
    "A rule as a tree: `{ version: 1, trigger: { events, when, schedule }, steps }`. When an event of `events` matches `when`, the steps run in order.",
    '`when` is `{ match: "all" | "any", conditions }`: every condition must match, or one of them. With no conditions, every event matches.',
    'A `schedule` trigger runs at a time instead: `events` is `["schedule"]` alone, `when` has no conditions, and `schedule` is `{ frequency: "daily" | "weekdays" | "weekly", day, time, timeZone }`. Its steps send a summary of the project\'s activity since the previous time, and nothing when there was none. Branches, Wait for review and `requestReview` don\'t run on a schedule.',
    'A step is an action, `{ id, type: "action", action }`; a branch, `{ id, type: "branch", paths, otherwise }`; a delay, `{ id, type: "delay", minutes }`; or a Wait for review, `{ id, type: "waitForReview", timeoutMinutes, approved, rejected, timedOut }`.',
    "A branch runs the steps of its first path whose `when` matches, each path being `{ id, name, when, steps }` with one condition at least, or else the steps of `otherwise`, `{ id, steps }`.",
    "A delay holds the run for `minutes`, then runs the steps after it.",
    "A Wait for review holds the run until the build is approved or rejected, then runs the steps of `approved` or `rejected`, or those of `timedOut` after `timeoutMinutes`, each path being `{ id, steps }`. It needs `build.completed` as the trigger's only event.",
    "Nothing follows a branch or a Wait for review: put the steps after it in its paths.",
    `Ids are unique in the graph, up to 64 letters, digits, \`-\` or \`_\`. A graph has ${MAX_AUTOMATION_STEPS} steps at most, paths nest ${MAX_AUTOMATION_BRANCH_DEPTH} deep and a branch has ${MAX_AUTOMATION_BRANCH_PATHS} paths. A delay or a timeout lasts 1 minute to ${MAX_WAIT_DAYS} days.`,
  ].join(" "),
  id: "AutomationGraph",
});
