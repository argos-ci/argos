import { invariant } from "@argos/util/invariant";

import { knex } from "@/database";
import { Build, BuildRequestedReviewer, User } from "@/database/models";
import { sendNotification } from "@/notification";
import {
  getAccountUserIds,
  resolveProjectMemberUserIds,
} from "@/project/members";
import { getArgosBotUserId } from "@/util/argos-bot";

/** Who asks for a review: a person, or an automation rule on behalf of Argos. */
type ReviewRequester = { userId: string } | { automationRuleName: string };

/**
 * Request the given users (by public account id) to review a build. Idempotent:
 * users already requested are ignored (no duplicate, no second notification).
 * Newly-requested reviewers receive a `review_requested` notification. Returns
 * the database ids of the users it could ask, requested now or before.
 */
export async function addBuildReviewers(input: {
  build: Build;
  accountIds: string[];
  requester: ReviewRequester;
}): Promise<string[]> {
  const { build, accountIds, requester } = input;
  const { project } = build;
  invariant(project, "Build project not found");
  const requestedById =
    "userId" in requester ? requester.userId : await getArgosBotUserId();
  const userIds = (await resolveProjectMemberUserIds({ project, accountIds }))
    // You can't request yourself as a reviewer.
    .filter((userId) => userId !== requestedById);
  if (userIds.length === 0) {
    return [];
  }

  // Insert atomically: `onConflict().ignore()` makes concurrent requests safe
  // and the returning rows tell us which reviewers were actually added, so we
  // notify each person only once. `createdAt`/`updatedAt` fall back to their
  // database defaults.
  const inserted = await knex("build_requested_reviewers")
    .insert(
      userIds.map((userId) => ({ buildId: build.id, userId, requestedById })),
    )
    .onConflict(["buildId", "userId"])
    .ignore()
    .returning("userId");

  const newReviewerIds = inserted.map((row) => row.userId as string);

  if (newReviewerIds.length > 0) {
    await notifyReviewersRequested({
      build,
      requester,
      recipients: newReviewerIds,
    });
  }

  return userIds;
}

/**
 * Cancel the review requests for the given users (by public account id) on a
 * build. Removing a reviewer that wasn't requested is a no-op.
 */
export async function removeBuildReviewers(input: {
  build: Build;
  accountIds: string[];
}): Promise<void> {
  const { build, accountIds } = input;
  const userIds = await getAccountUserIds(accountIds);
  if (userIds.length === 0) {
    return;
  }
  await BuildRequestedReviewer.query()
    .delete()
    .where("buildId", build.id)
    .whereIn("userId", userIds);
}

async function getUserDisplayName(userId: string): Promise<string | null> {
  const user = await User.query().findById(userId).withGraphFetched("account");
  return user?.account?.displayName ?? null;
}

/**
 * Notify the newly-requested reviewers that their review was requested. The
 * requester is never notified of their own request.
 */
async function notifyReviewersRequested(input: {
  build: Build;
  requester: ReviewRequester;
  recipients: string[];
}): Promise<void> {
  const { build, requester, recipients } = input;
  const { project } = build;
  invariant(project?.account, "project account not found");
  const [requesterName, buildUrl] = await Promise.all([
    "userId" in requester ? getUserDisplayName(requester.userId) : null,
    build.getUrl(),
  ]);
  await sendNotification({
    type: "review_requested",
    data: {
      accountSlug: project.account.slug,
      projectName: project.name,
      buildNumber: build.number,
      buildName: build.name,
      buildUrl,
      requesterName,
      automationRuleName:
        "automationRuleName" in requester ? requester.automationRuleName : null,
    },
    recipients,
  });
}
