// The models build their schemas from this module: like `./actions/schema`, it
// must not reach the handlers.
import {
  createAutomationGraphSchema,
  getLinearAutomationRule,
  type AutomationGraph,
} from "@argos/schemas/automation-graph";
import { invariant } from "@argos/util/invariant";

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

/**
 * A graph in the flat shape the APIs still describe rules with. They create
 * linear graphs only.
 */
export function requireLinearAutomationRule(graph: AutomationRuleGraph) {
  const rule = getLinearAutomationRule(graph);
  invariant(
    rule,
    "An automation rule with branches or matching any condition has no flat shape",
  );
  return rule;
}
