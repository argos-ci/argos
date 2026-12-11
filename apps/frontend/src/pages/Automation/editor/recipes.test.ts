import { describe, expect, it } from "vitest";

import {
  findNode,
  getGraphProblems,
  getMisfitSteps,
  TRIGGER_ID,
} from "./graph";
import { AUTOMATION_RECIPES } from "./recipes";

const names = { channels: {}, members: {}, webhooks: {} };

describe("AUTOMATION_RECIPES", () => {
  it.each(AUTOMATION_RECIPES.map((recipe) => [recipe.name, recipe]))(
    "leaves only targets to pick in %s",
    (_name, recipe) => {
      const graph = recipe.createGraph();
      const problems = getGraphProblems(graph, names);
      expect(getMisfitSteps(graph)).toEqual([]);
      expect(problems.graph).toBeNull();
      expect(problems.panels.size).toBe(0);
      expect(problems.nodes.size).toBeGreaterThan(0);
      for (const id of problems.nodes.keys()) {
        expect(id).not.toBe(TRIGGER_ID);
        expect(findNode(graph, id)).toMatchObject({
          kind: "step",
          step: { type: "action" },
        });
      }
    },
  );
});
