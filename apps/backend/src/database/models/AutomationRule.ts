import { getLinearAutomationRule } from "@argos/schemas/automation-graph";
import { invariant } from "@argos/util/invariant";
import type { JSONSchema, Pojo } from "objection";
import { ValidationError } from "objection";
import { z } from "zod";

import {
  AutomationRuleGraphSchema,
  type AutomationRuleGraph,
} from "@/automation/graph";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { Project } from "./Project";

/**
 * The columns the release from before graphs reads, until a later migration
 * drops them. That release cannot run a graph that branches, so no event
 * triggers one there.
 */
function getLegacyColumns(graph: AutomationRuleGraph) {
  const rule = getLinearAutomationRule(graph);
  return {
    on: rule?.events ?? [],
    if: { all: rule?.conditions ?? [] },
    then: rule?.actions ?? [],
  };
}

export class AutomationRule extends Model {
  static override tableName = "automation_rules";

  static override get jsonAttributes() {
    return ["on", "if", "then", "graph"];
  }

  static get schema() {
    return z.object({
      active: z.boolean(),
      name: z.string().min(3).max(100),
      projectId: z.string(),
      graph: AutomationRuleGraphSchema,
    });
  }

  static override get jsonSchema() {
    return {
      allOf: [
        timestampsSchema,
        z.toJSONSchema(AutomationRule.schema.omit({ graph: true }), {
          io: "input",
        }) as JSONSchema,
        // A graph is recursive, which an inlined JSON Schema cannot reference:
        // `$afterValidate` checks it against its Zod schema.
        {
          type: "object",
          required: ["graph"],
          properties: { graph: { type: "object" } },
        },
      ],
    };
  }

  override $afterValidate(json: Pojo) {
    if (json["graph"] === undefined) {
      return;
    }
    const result = AutomationRuleGraphSchema.safeParse(json["graph"]);
    if (!result.success) {
      const [issue] = result.error.issues;
      invariant(issue, "A graph failed to parse without an issue");
      throw new ValidationError({
        type: "ModelValidation",
        message: `graph.${issue.path.join(".")}: ${issue.message}`,
      });
    }
  }

  override $formatDatabaseJson(json: Pojo): Pojo {
    if (json["graph"] !== undefined) {
      Object.assign(json, getLegacyColumns(this.graph));
    }
    return super.$formatDatabaseJson(json);
  }

  active!: z.infer<typeof AutomationRule.schema>["active"];
  name!: z.infer<typeof AutomationRule.schema>["name"];
  projectId!: z.infer<typeof AutomationRule.schema>["projectId"];
  graph!: AutomationRuleGraph;

  static override relationMappings = {
    project: {
      relation: Model.BelongsToOneRelation,
      modelClass: Project,
      join: {
        from: "automation_rules.projectId",
        to: "projects.id",
      },
    },
  };

  project?: Project;
}
