import { invariant } from "@argos/util/invariant";
import type { TransactionOrKnex } from "objection";

import { recordAuditTrail, type AuditActor } from "@/audit-log/record";
import { transaction } from "@/database";
import { Project, TestResolution, type Test } from "@/database/models";
import { autoSubscribeUserToTest } from "@/database/services/test-notification-subscription";

export type TestResolutionPullRequest = { number: number; url: string };

/**
 * Mark a test as fixed. Resolving it in another commit or pull request, or
 * after a regression, replaces the resolution. Whoever resolves it follows the
 * test, even when it was already resolved that way, so they hear about it
 * flaking again.
 */
export async function resolveTest(input: {
  test: Pick<Test, "id" | "projectId">;
  /** Null when a pull request resolved it and its author has no Argos account. */
  userId: string | null;
  actor: AuditActor;
  /** The commit carrying the fix. Null resolves it from now on. */
  commit: string | null;
  pullRequest: TestResolutionPullRequest | null;
}): Promise<TestResolution> {
  const { test, userId, actor, commit, pullRequest } = input;

  const now = new Date().toISOString();
  const resolution = await transaction(async (trx) => {
    const [written] = await TestResolution.query(trx)
      .insert([
        {
          testId: test.id,
          projectId: test.projectId,
          status: "resolved",
          resolvedAt: now,
          resolvedById: userId,
          commit,
          pullRequestNumber: pullRequest?.number ?? null,
          pullRequestUrl: pullRequest?.url ?? null,
          // A commit lands with the first reference build containing it.
          landedAt: commit ? null : now,
          regressedAt: null,
          regressedBuildId: null,
        },
      ])
      .onConflict("testId")
      .merge([
        "updatedAt",
        "status",
        "resolvedAt",
        "resolvedById",
        "commit",
        "pullRequestNumber",
        "pullRequestUrl",
        "landedAt",
        "regressedAt",
        "regressedBuildId",
      ])
      // Resolving a test the way it already is changes nothing: its resolver
      // keeps the credit and its feed gets no second entry, even when a double
      // click or a webhook redelivery races the first call.
      .where((query) =>
        query
          .whereNot("test_resolutions.status", "resolved")
          .orWhereRaw(
            "test_resolutions.commit IS DISTINCT FROM excluded.commit",
          )
          .orWhereRaw(
            'test_resolutions."pullRequestUrl" IS DISTINCT FROM excluded."pullRequestUrl"',
          ),
      )
      .returning("*");
    // On a conflict left alone, Objection hands back the input, without an id.
    if (!written?.id) {
      return TestResolution.query(trx)
        .findOne({ testId: test.id })
        .throwIfNotFound();
    }
    await recordAuditTrail({
      trx,
      actor,
      action: "test.resolved",
      accountId: await getProjectAccountId(test.projectId, trx),
      projectId: test.projectId,
      testId: test.id,
      data: { commit, pullRequest },
    });
    return written;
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
  actor: AuditActor;
}): Promise<void> {
  const { test, actor } = input;
  await transaction(async (trx) => {
    const deleted = await TestResolution.query(trx)
      .where({ testId: test.id })
      .delete();
    if (deleted === 0) {
      return;
    }
    await recordAuditTrail({
      trx,
      actor,
      action: "test.unresolved",
      accountId: await getProjectAccountId(test.projectId, trx),
      projectId: test.projectId,
      testId: test.id,
    });
  });
}

async function getProjectAccountId(
  projectId: string,
  trx: TransactionOrKnex,
): Promise<string> {
  const project = await Project.query(trx)
    .select("accountId")
    .findById(projectId);
  invariant(project, "A test was resolved in a missing project");
  return project.accountId;
}
