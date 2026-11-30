import { truncate } from "@argos/util/string";

import { Commit, type CommitSource } from "@/database/models";

/**
 * Commit titles and author names are written by whoever pushes, so they are
 * kept to what fits a notification field.
 */
const MAX_LENGTH = 100;

export type CommitInput = {
  projectId: string;
  sha: string;
  message: string;
  authorName: string | null;
  source: CommitSource;
};

/**
 * Record the title and author of a commit, unless the project has them already.
 */
export async function saveCommit(input: CommitInput): Promise<void> {
  const [title = ""] = input.message.split("\n", 1);
  await Commit.query()
    .insert({
      projectId: input.projectId,
      sha: input.sha,
      title: truncate(title.trim(), MAX_LENGTH) || null,
      authorName: truncate(input.authorName?.trim() ?? "", MAX_LENGTH) || null,
      source: input.source,
    })
    .onConflict(["projectId", "sha"])
    .ignore();
}
