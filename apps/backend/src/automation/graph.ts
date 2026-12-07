// The models build their schemas from this module: like `./actions/schema`, it
// must not reach the handlers.
import {
  createAutomationGraphSchema,
  getAutomationGraphActions,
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

/**
 * A graph in the flat shape the APIs still describe rules with. Exact for a
 * linear graph, the only kind they create. For one that branches, it lists the
 * actions of every path, and the trigger's conditions without what they match.
 */
export function getFlatAutomationRule(graph: AutomationRuleGraph) {
  return {
    events: graph.trigger.events,
    conditions: graph.trigger.when.conditions,
    actions: getAutomationGraphActions(graph),
  };
}
