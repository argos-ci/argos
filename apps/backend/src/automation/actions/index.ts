import { checkIsTestableActionType } from "@argos/schemas/automation-action";
import { invariant } from "@argos/util/invariant";

import type { AutomationActionRun } from "@/database/models/AutomationActionRun";

import type { AutomationAction } from "../defineAutomationAction";
import type { AutomationMessage } from "../types/events";
import * as callWebhook from "./callWebhook";
import * as requestReview from "./requestReview";
import type { AutomationActionTypeDef } from "./schema";
import * as sendDiscordMessage from "./sendDiscordMessage";
import * as sendEmail from "./sendEmail";
import * as sendMsTeamsMessage from "./sendMsTeamsMessage";
import * as sendSlackMessage from "./sendSlackMessage";

type ActionPayloads = {
  [
    Action in AutomationActionTypeDef as Action["action"]
  ]: Action["actionPayload"];
};

type ActionName = keyof ActionPayloads;

/**
 * Keyed by the names in `AutomationActionSchema`: an action added there
 * without a handler here, or the reverse, fails to type-check.
 */
const AUTOMATION_ACTIONS: {
  [Name in ActionName]: AutomationAction<ActionPayloads[Name]>;
} = {
  sendSlackMessage: sendSlackMessage.automationAction,
  sendMsTeamsMessage: sendMsTeamsMessage.automationAction,
  sendDiscordMessage: sendDiscordMessage.automationAction,
  requestReview: requestReview.automationAction,
  callWebhook: callWebhook.automationAction,
  sendEmail: sendEmail.automationAction,
};

/**
 * An action whose payload type follows its name. Typing the name as a
 * generic keeps the pairing that `AutomationActionTypeDef` loses once its
 * handler is looked up: the union would widen `process`/`test` to a union of
 * signatures, which only accepts a payload satisfying every action at once.
 */
type ActionOf<Name extends ActionName> = {
  action: Name;
  actionPayload: ActionPayloads[Name];
};

/**
 * Run an action for real.
 */
export async function processAutomationAction<Name extends ActionName>(args: {
  action: ActionOf<Name>;
  ctx: { automationActionRun: AutomationActionRun };
}): Promise<void> {
  const { action, ctx } = args;
  await AUTOMATION_ACTIONS[action.action].process({
    payload: action.actionPayload,
    ctx,
  });
}

/** Whether an action can be sent once as a test. */
export function checkIsTestableAction(action: AutomationActionTypeDef) {
  return checkIsTestableActionType(action.action);
}

/**
 * Run an action in test mode, without persisting an action run.
 */
export async function testAutomationAction<Name extends ActionName>(args: {
  action: ActionOf<Name>;
  message: AutomationMessage;
}): Promise<void> {
  const { action, message } = args;
  const { test } = AUTOMATION_ACTIONS[action.action];
  invariant(test, `The ${action.action} action was tested, which it can't be`);
  await test({ payload: action.actionPayload, message });
}
