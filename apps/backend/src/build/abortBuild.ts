import { pushBuildNotification } from "@/build-notification";
import { Build, type BuildAbortReason } from "@/database/models";

/**
 * End a build that can't take the rest of its screenshots, so its pull request
 * check fails with the reason instead of staying queued.
 *
 * Only a pending build is aborted, and the request that aborts it is the one
 * that notifies: the shards of a parallel build are all refused. A refused
 * build can still be finalized once the account has capacity again, which the
 * build job then processes like any other.
 */
export async function abortBuild(build: Build, reason: BuildAbortReason) {
  const aborted = await Build.query()
    .patch({ jobStatus: "aborted", abortReason: reason })
    .where({ id: build.id, jobStatus: "pending" });
  if (aborted > 0) {
    await pushBuildNotification({ buildId: build.id, type: "aborted" });
  }
}
