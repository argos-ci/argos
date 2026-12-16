import type { RelationMappings } from "objection";

import { SHA256_REGEX } from "@/util/validation";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { Project } from "./Project";

const TEST_CASE_KINDS = ["test", "file"] as const;

export type TestCaseKind = (typeof TEST_CASE_KINDS)[number];

/**
 * A test or a test file, as test reports name it. Unrelated to {@link Test},
 * which is a snapshot followed across builds: one per snapshot name.
 *
 * A file is a row of its own, with an empty title path, holding the time the
 * file takes outside its tests (setup, imports, `beforeAll`): runners shard
 * by file, so balancing needs it.
 */
export class TestCase extends Model {
  static override tableName = "test_cases";

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object" as const,
        required: ["projectId", "key", "kind", "file", "titlePath"],
        properties: {
          projectId: { type: "string" },
          key: { type: "string", pattern: SHA256_REGEX.source },
          kind: { type: "string", enum: [...TEST_CASE_KINDS] },
          file: { type: "string", maxLength: 1024 },
          titlePath: { type: "array", items: { type: "string" } },
          variant: { type: ["string", "null"], maxLength: 255 },
        },
      },
    ],
  };

  projectId!: string;
  key!: string;
  kind!: TestCaseKind;
  /** Relative to the repository root, with `/` separators. */
  file!: string;
  /** Describe titles then the test title. Empty for a file. */
  titlePath!: string[];
  /** The runner's project (a browser, an environment), when it has some. */
  variant!: string | null;

  static override get relationMappings(): RelationMappings {
    return {
      project: {
        relation: Model.BelongsToOneRelation,
        modelClass: Project,
        join: {
          from: "test_cases.projectId",
          to: "projects.id",
        },
      },
    };
  }

  project?: Project;
}
