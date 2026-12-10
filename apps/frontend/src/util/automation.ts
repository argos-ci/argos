import {
  type AutomationInputCondition,
  type AutomationInputGlobCondition,
  type AutomationInputNotCondition,
} from "@argos/schemas/automation-condition";
import {
  AUTOMATION_EVENT_LABELS,
  type AutomationEvent,
} from "@argos/schemas/automation-event";

/**
 * Check if the condition is a "neq" one.
 */
export function checkIsNotCondition(
  condition: AutomationInputCondition,
): condition is AutomationInputNotCondition {
  return "not" in condition && condition.not !== undefined;
}

/**
 * Check if the condition is a "glob" one.
 */
export function checkIsGlobCondition(
  condition: AutomationInputCondition | AutomationInputNotCondition["not"],
): condition is AutomationInputGlobCondition {
  return "glob" in condition && condition.glob !== undefined;
}

/** The label of an automation event. */
export function getAutomationEventLabel(event: AutomationEvent): string {
  return AUTOMATION_EVENT_LABELS[event];
}
