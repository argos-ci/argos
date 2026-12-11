// The models build their schemas from this module: like `./actions/schema`, it
// must not reach the handlers.
import {
  createAutomationGraphSchema,
  type AutomationGraph,
} from "@argos/schemas/automation-graph";

import {
  AutomationActionSchema,
  type AutomationActionTypeDef,
} from "./actions/schema";

/**
 * A rule's graph as stored, its actions' targets resolved.
 */
export const AutomationRuleGraphSchema = createAutomationGraphSchema(
  AutomationActionSchema,
);

export type AutomationRuleGraph = AutomationGraph<AutomationActionTypeDef>;
