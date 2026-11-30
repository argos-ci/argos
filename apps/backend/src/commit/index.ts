import { AutomationRule, type Build, type Project } from "@/database/models";

import { buildCommitJob } from "./job";
import { saveCommit } from "./save";

export type CommitDetails = {
  sha: string;
  title: string;
  authorName: string | null;
};

/**
 * Record the title and author of a new build's commit: the ones the CLI sent,
 * or else the ones the repository's provider tells, fetched in the background
 * when a rule of the project may notify about the build.
 */
export async function recordBuildCommit(input: {
  project: Project;
  build: Build;
  details: CommitDetails | null;
}): Promise<void> {
  const { project, build, details } = input;
  if (details) {
    await saveCommit({
      projectId: project.id,
      sha: details.sha,
      message: details.title,
      authorName: details.authorName,
      source: "cli",
    });
    return;
  }
  if (!project.githubRepositoryId && !project.gitlabProjectId) {
    return;
  }
  const rule = await AutomationRule.query()
    .select("id")
    .findOne({ projectId: project.id, active: true });
  if (rule) {
    await buildCommitJob.push(build.id);
  }
}
