import { transaction } from "@/database";
import { AuditTrail, TestResolution, type Test } from "@/database/models";
import { autoSubscribeUserToTest } from "@/database/services/test-notification-subscription";
import { getArgosBotUserId } from "@/util/argos-bot";

export type TestResolutionPullRequest = { number: number; url: string };

/**
 * Mark a test as fixed. Resolving again replaces the previous resolution and
 * clears a regression. The resolver follows the test, so they hear about it
 * flaking again.
 */
export async function resolveTest(input: {
  test: Pick<Test, "id" | "projectId">;
  /** Null when a pull request resolved it and its author has no Argos account. */
  userId: string | null;
  /** The commit carrying the fix. Null resolves it from now on. */
  commit: string | null;
  pullRequest: TestResolutionPullRequest | null;
}): Promise<TestResolution> {
  const { test, userId, commit, pullRequest } = input;

  const existing = await TestResolution.query().findOne({ testId: test.id });
  if (
    existing &&
    existing.status === "resolved" &&
    existing.commit === commit &&
    existing.pullRequestUrl === (pullRequest?.url ?? null)
  ) {
    return existing;
  }

  const now = new Date().toISOString();
  const trailUserId = userId ?? (await getArgosBotUserId());
  const resolution = await transaction(async (trx) => {
    const [resolution] = await Promise.all([
      TestResolution.query(trx)
        .insert({
          testId: test.id,
          projectId: test.projectId,
          status: "resolved",
          resolvedAt: now,
          resolvedById: userId,
          commit,
          pullRequestNumber: pullRequest?.number ?? null,
          pullRequestUrl: pullRequest?.url ?? null,
          regressedAt: null,
          regressedBuildId: null,
        })
        .onConflict("testId")
        .merge([
          "updatedAt",
          "status",
          "resolvedAt",
          "resolvedById",
          "commit",
          "pullRequestNumber",
          "pullRequestUrl",
          "regressedAt",
          "regressedBuildId",
        ])
        .returning("*"),
      AuditTrail.query(trx).insert({
        date: now,
        projectId: test.projectId,
        testId: test.id,
        userId: trailUserId,
        fingerprint: null,
        action: "test.resolved",
        commit,
        pullRequestNumber: pullRequest?.number ?? null,
        pullRequestUrl: pullRequest?.url ?? null,
      }),
    ]);
    return resolution;
  });

  if (userId) {
    await autoSubscribeUserToTest({ testId: test.id, userId });
  }

  return resolution;
}

/**
 * Mark a test as not fixed: it no longer regresses. Does nothing when the test
 * has no resolution.
 */
export async function unresolveTest(input: {
  test: Pick<Test, "id" | "projectId">;
  userId: string;
}): Promise<void> {
  const { test, userId } = input;
  await transaction(async (trx) => {
    const deleted = await TestResolution.query(trx)
      .where({ testId: test.id })
      .delete();
    if (deleted === 0) {
      return;
    }
    await AuditTrail.query(trx).insert({
      date: new Date().toISOString(),
      projectId: test.projectId,
      testId: test.id,
      userId,
      fingerprint: null,
      action: "test.unresolved",
    });
  });
}
