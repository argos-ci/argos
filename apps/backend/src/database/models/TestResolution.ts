import type { RelationMappings } from "objection";

import { GIT_COMMIT_SHA_REGEX } from "@/util/validation";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { Build } from "./Build";
import { Project } from "./Project";
import { Test } from "./Test";
import { User } from "./User";

const TEST_RESOLUTION_STATUSES = [
  /** Marked as fixed, and no qualifying build saw it flake since. */
  "resolved",
  /** A build containing the fix saw it flake again. */
  "regressed",
] as const;

export type TestResolutionStatus = (typeof TEST_RESOLUTION_STATUSES)[number];

/**
 * A test someone marked as fixed, and whether it flaked again since. A test
 * without a row is unresolved: unresolving deletes the row, and the history
 * lives in `audit_trails`.
 */
export class TestResolution extends Model {
  static override tableName = "test_resolutions";

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object" as const,
        required: ["testId", "projectId", "status", "resolvedAt"],
        properties: {
          testId: { type: "string" },
          projectId: { type: "string" },
          status: { type: "string", enum: [...TEST_RESOLUTION_STATUSES] },
          resolvedAt: { type: "string" },
          resolvedById: { type: ["string", "null"] },
          commit: {
            anyOf: [
              { type: "null" },
              { type: "string", pattern: GIT_COMMIT_SHA_REGEX.source },
            ],
          },
          pullRequestNumber: { type: ["integer", "null"] },
          pullRequestUrl: { type: ["string", "null"] },
          landedAt: { type: ["string", "null"] },
          regressedAt: { type: ["string", "null"] },
          regressedBuildId: { type: ["string", "null"] },
        },
      },
    ],
  };

  testId!: string;
  projectId!: string;
  status!: TestResolutionStatus;
  resolvedAt!: string;
  /**
   * Who resolved it. Null when a pull request resolved it and its author has
   * no Argos account, or once the user is deleted.
   */
  resolvedById!: string | null;
  /**
   * The commit carrying the fix: only builds containing it can regress the
   * test. Null when it was resolved from `resolvedAt` on.
   */
  commit!: string | null;
  /** The pull request whose description resolved the test, set with its URL. */
  pullRequestNumber!: number | null;
  pullRequestUrl!: string | null;
  /**
   * When the fix reached the reference branch: `resolvedAt` without a commit,
   * otherwise the first reference build containing it, null until then. The
   * change rate since the fix counts from there.
   */
  landedAt!: string | null;
  regressedAt!: string | null;
  /** The build that saw it flake again, null once that build is deleted. */
  regressedBuildId!: string | null;

  static override get relationMappings(): RelationMappings {
    return {
      test: {
        relation: Model.BelongsToOneRelation,
        modelClass: Test,
        join: { from: "test_resolutions.testId", to: "tests.id" },
      },
      project: {
        relation: Model.BelongsToOneRelation,
        modelClass: Project,
        join: { from: "test_resolutions.projectId", to: "projects.id" },
      },
      resolvedBy: {
        relation: Model.BelongsToOneRelation,
        modelClass: User,
        join: { from: "test_resolutions.resolvedById", to: "users.id" },
      },
      regressedBuild: {
        relation: Model.BelongsToOneRelation,
        modelClass: Build,
        join: { from: "test_resolutions.regressedBuildId", to: "builds.id" },
      },
    };
  }

  test?: Test;
  project?: Project;
  resolvedBy?: User | null;
  regressedBuild?: Build | null;
}
