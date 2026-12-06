import { Model, type JSONSchema } from "objection";
import { z } from "zod";

import { Build } from "./Build";
import { Project } from "./Project";
import { Test } from "./Test";
import { User } from "./User";

const ActionSchema = z.enum([
  "files.ignored",
  "files.unignored",
  "project.deleted",
  "media_version.deleted",
  "test.resolved",
  "test.unresolved",
  "test.regressed",
]);

export type AuditTrailAction = z.infer<typeof ActionSchema>;

const TestChangeRateSchema = z.object({
  /** Reference builds that captured a change on the test since its fix. */
  changes: z.int().min(0),
  /** Reference builds that captured the test since its fix. */
  builds: z.int().min(0),
  /** The same, in the 30 days before it was resolved. */
  previousChanges: z.int().min(0),
  previousBuilds: z.int().min(0),
});

export type TestChangeRate = z.infer<typeof TestChangeRateSchema>;

/** Null when the test regressed on a recurring change. */
const TestRegressedDataSchema = z
  .object({
    /** It kept changing as often as before its fix: since the fix and before. */
    changeRate: TestChangeRateSchema,
  })
  .nullable();

const TestResolvedDataSchema = z.object({
  /** The commit carrying the fix, when one was given. */
  commit: z.string().nullable(),
  /** The pull request whose description resolved the test. */
  pullRequest: z.object({ number: z.int(), url: z.string() }).nullable(),
});

/** What each action keeps in `data`. */
export type AuditTrailData = {
  "files.ignored": null;
  "files.unignored": null;
  "project.deleted": { projectName: string };
  /**
   * A deleted media version still counts in the usage of the period it was
   * uploaded in.
   */
  "media_version.deleted": {
    mediaVersionId: string;
    uploadedAt: string;
    billedUnits: number;
  };
  "test.resolved": z.infer<typeof TestResolvedDataSchema>;
  "test.unresolved": null;
  "test.regressed": z.infer<typeof TestRegressedDataSchema>;
};

export class AuditTrail extends Model {
  static override tableName = "audit_trails";

  static override get jsonSchema() {
    return {
      type: "object",
      required: ["date", "projectId", "action"],
      properties: {
        id: { type: "string" },
        date: { type: "string" },
        projectId: { type: "string" },
        testId: { type: ["string", "null"] },
        userId: { type: ["string", "null"] },
        fingerprint: { type: ["string", "null"] },
        action: z.toJSONSchema(ActionSchema) as JSONSchema,
        data: { type: ["object", "null"] },
        buildId: { type: ["string", "null"] },
      },
    };
  }

  id!: string;
  date!: string;
  projectId!: string;
  testId!: string | null;
  userId!: string | null;
  action!: AuditTrailAction;
  fingerprint!: string | null;
  data!: AuditTrailData[AuditTrailAction];
  /** `test.regressed`: the build that saw the test flake again. */
  buildId!: string | null;

  /** What a `test.resolved` entry keeps in `data`, null for another action. */
  $getTestResolvedData(): AuditTrailData["test.resolved"] | null {
    return this.action === "test.resolved"
      ? TestResolvedDataSchema.parse(this.data)
      : null;
  }

  /** What a `test.regressed` entry keeps in `data`, null for another action. */
  $getTestRegressedData(): AuditTrailData["test.regressed"] {
    return this.action === "test.regressed"
      ? TestRegressedDataSchema.parse(this.data)
      : null;
  }

  static override relationMappings = {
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

  project?: Project;
  test?: Test | null;
  user?: User | null;
  build?: Build | null;
}
