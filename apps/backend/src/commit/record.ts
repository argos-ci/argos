import { Commit, type Project } from "@/database/models";
import { checkHasActiveAutomationRule } from "@/database/services/automation-rule";

import { commitJob, toCommitFields, type CommitMessage } from "./job";

export type CommitDetails = CommitMessage & { sha: string };

/**
 * Record the title and author of a new build's commit: the ones the CLI sent,
 * or else the ones the repository's provider tells, fetched in the background
 * when an automation of the project may notify about the build.
 */
export async function recordBuildCommit(input: {
  project: Project;
  /** The commit the build shows, see `getBuildCommitSha`. */
  sha: string;
  details: CommitMessage | null;
}): Promise<void> {
  const { project, sha, details } = input;

  if (details) {
    const fields = {
      ...toCommitFields(details),
      source: "cli" as const,
      jobStatus: "complete" as const,
    };
    // On an ignored conflict Objection hands back the input, without an id.
    const [inserted] = await Commit.query()
      .insert([{ projectId: project.id, sha, ...fields }])
      .onConflict(["projectId", "sha"])
      .ignore()
      .returning("id");
    // The provider could not tell, or is yet to: what the CLI sent wins.
    if (!inserted?.id) {
      await Commit.query()
        .where({ projectId: project.id, sha })
        .where((query) =>
          query.whereNot("jobStatus", "complete").orWhereNull("title"),
        )
        .patch(fields);
    }
    return;
  }

  const source = project.githubRepositoryId
    ? "github"
    : project.gitlabProjectId
      ? "gitlab"
      : null;
  if (!source || !(await checkHasActiveAutomationRule(project.id))) {
    return;
  }
  const [inserted] = await Commit.query()
    .insert([{ projectId: project.id, sha, source, jobStatus: "pending" }])
    .onConflict(["projectId", "sha"])
    .ignore()
    .returning("id");
  if (inserted?.id) {
    await commitJob.push(inserted.id);
  }
}
