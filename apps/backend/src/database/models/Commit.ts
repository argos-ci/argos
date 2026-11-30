import type { RelationMappings } from "objection";

import { Model } from "../util/model";
import { timestampsSchema } from "../util/schemas";
import { Project } from "./Project";

const COMMIT_SOURCES = [
  /** Sent by the CLI with the build, so written by whoever holds its token. */
  "cli",
  "github",
  "gitlab",
] as const;

export type CommitSource = (typeof COMMIT_SOURCES)[number];

/**
 * The title and author of a commit a build ran on, shown in its notifications.
 *
 * Keyed by project rather than repository: the CLI writes these with a project
 * token, which then only sets what its own project shows. A SHA names the same
 * commit in every repository holding it, so the rows of a project relinked to
 * another repository stay right.
 */
export class Commit extends Model {
  static override tableName = "commits";

  static override jsonSchema = {
    allOf: [
      timestampsSchema,
      {
        type: "object" as const,
        required: ["projectId", "sha", "source"],
        properties: {
          projectId: { type: "string" },
          sha: { type: "string" },
          title: { type: ["string", "null"] },
          authorName: { type: ["string", "null"] },
          source: { type: "string", enum: [...COMMIT_SOURCES] },
        },
      },
    ],
  };

  projectId!: string;
  sha!: string;
  /** First line of the commit message. */
  title!: string | null;
  authorName!: string | null;
  source!: CommitSource;

  static override get relationMappings(): RelationMappings {
    return {
      project: {
        relation: Model.BelongsToOneRelation,
        modelClass: Project,
        join: { from: "commits.projectId", to: "projects.id" },
      },
    };
  }

  project?: Project;
}
