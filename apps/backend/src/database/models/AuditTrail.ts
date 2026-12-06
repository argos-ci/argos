import {
  AuditLogAuthTypeSchema,
  type AuditLogAuthType,
} from "@argos/schemas/audit-log";
import { Model, type JSONSchema } from "objection";
import { z } from "zod";

import type { RequestSource } from "@/agent/request";
import {
  AUDIT_TRAIL_DATA,
  AuditTrailActionSchema,
  type AuditTrailAction,
  type AuditTrailData,
} from "@/audit-log/data";

import { Account } from "./Account";
import { Build } from "./Build";
import { Project } from "./Project";
import { Test } from "./Test";
import { User } from "./User";

export class AuditTrail extends Model {
  static override tableName = "audit_trails";

  static override get jsonSchema() {
    return {
      type: "object",
      required: ["date", "accountId", "action"],
      properties: {
        id: { type: "string" },
        date: { type: "string" },
        accountId: { type: "string" },
        projectId: { type: ["string", "null"] },
        testId: { type: ["string", "null"] },
        userId: { type: ["string", "null"] },
        authType: {
          anyOf: [
            z.toJSONSchema(AuditLogAuthTypeSchema) as JSONSchema,
            { type: "null" },
          ],
        },
        source: { type: ["string", "null"], enum: ["cli", "mcp", null] },
        agent: { type: ["string", "null"] },
        fingerprint: { type: ["string", "null"] },
        action: z.toJSONSchema(AuditTrailActionSchema) as JSONSchema,
        data: { type: ["object", "null"] },
        buildId: { type: ["string", "null"] },
      },
    };
  }

  id!: string;
  date!: string;
  /**
   * Always written. The column stays nullable until no process from before the
   * audit log can insert a row without it.
   */
  accountId!: string;
  projectId!: string | null;
  testId!: string | null;
  userId!: string | null;
  authType!: AuditLogAuthType | null;
  source!: RequestSource | null;
  agent!: string | null;
  action!: AuditTrailAction;
  fingerprint!: string | null;
  data!: AuditTrailData[AuditTrailAction];
  /** `test.regressed`: the build that saw the test flake again. */
  buildId!: string | null;

  /** What a `test.resolved` entry keeps in `data`, null for another action. */
  $getTestResolvedData(): AuditTrailData["test.resolved"] | null {
    return this.action === "test.resolved"
      ? AUDIT_TRAIL_DATA["test.resolved"].parse(this.data)
      : null;
  }

  /** What a `test.regressed` entry keeps in `data`, null for another action. */
  $getTestRegressedData(): AuditTrailData["test.regressed"] {
    return this.action === "test.regressed"
      ? AUDIT_TRAIL_DATA["test.regressed"].parse(this.data)
      : null;
  }

  static override relationMappings = {
    account: {
      relation: Model.BelongsToOneRelation,
      modelClass: Account,
      join: {
        from: "audit_trails.accountId",
        to: "accounts.id",
      },
    },
    project: {
      relation: Model.BelongsToOneRelation,
      modelClass: Project,
      join: {
        from: "audit_trails.projectId",
        to: "projects.id",
      },
    },
    test: {
      relation: Model.BelongsToOneRelation,
      modelClass: Test,
      join: {
        from: "audit_trails.testId",
        to: "tests.id",
      },
    },
    user: {
      relation: Model.BelongsToOneRelation,
      modelClass: User,
      join: {
        from: "audit_trails.userId",
        to: "users.id",
      },
    },
    build: {
      relation: Model.BelongsToOneRelation,
      modelClass: Build,
      join: {
        from: "audit_trails.buildId",
        to: "builds.id",
      },
    },
  };

  account?: Account | null;
  project?: Project | null;
  test?: Test | null;
  user?: User | null;
  build?: Build | null;
}
