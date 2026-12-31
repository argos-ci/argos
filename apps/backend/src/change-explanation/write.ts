import type { TransactionOrKnex } from "objection";

import { getBuildReviewableDiffIds } from "@/build/approval";
import { createInvalidDiffIdsError } from "@/build/invalid-diff-ids";
import {
  ChangeExplanation,
  ChangeExplanationDiff,
  ScreenshotDiff,
  type Build,
} from "@/database/models";
import type { ChangeExplanationVerdict } from "@/database/models/ChangeExplanation";
import { transaction } from "@/database/transaction";
import { isValidPgBigInt } from "@/database/util/biginteger";

import { publishExplanationsChange } from "./events";
import { toBuildExplanation, type BuildExplanation } from "./list";

export async function createChangeExplanation(input: {
  build: Build;
  userId: string;
  /** See `agent/request.ts` for how a request is attributed to an agent. */
  agent: string | null;
  verdict: ChangeExplanationVerdict;
  reason: string;
  screenshotDiffIds: string[];
}): Promise<BuildExplanation> {
  const { build, userId, agent, verdict, reason } = input;
  const screenshotDiffIds = await resolveExplainedDiffIds({
    build,
    screenshotDiffIds: input.screenshotDiffIds,
  });
  const explanation = await transaction(async (trx) => {
    const explanation = await ChangeExplanation.query(trx).insertAndFetch({
      buildId: build.id,
      userId,
      agent,
      verdict,
      reason,
    });
    await insertExplainedDiffs({ explanation, screenshotDiffIds, trx });
    return explanation;
  });
  await publishExplanationsChange(build.id);
  return { explanation, buildNumber: build.number, screenshotDiffIds };
}

export async function updateChangeExplanation(input: {
  build: Build;
  explanation: ChangeExplanation;
  verdict?: ChangeExplanationVerdict | undefined;
  reason?: string | undefined;
  /** Replaces the diffs it covers. */
  screenshotDiffIds?: string[] | undefined;
}): Promise<BuildExplanation> {
  const { build, verdict, reason } = input;
  const screenshotDiffIds = input.screenshotDiffIds
    ? await resolveExplainedDiffIds({
        build,
        screenshotDiffIds: input.screenshotDiffIds,
      })
    : null;
  const updated = await transaction(async (trx) => {
    const explanation = await input.explanation.$query(trx).patchAndFetch({
      ...(verdict !== undefined && { verdict }),
      ...(reason !== undefined && { reason }),
    });
    if (screenshotDiffIds) {
      await ChangeExplanationDiff.query(trx)
        .where("changeExplanationId", explanation.id)
        .delete();
      await insertExplainedDiffs({ explanation, screenshotDiffIds, trx });
    }
    return explanation.$fetchGraph("explainedDiffs", { transaction: trx });
  });
  await publishExplanationsChange(build.id);
  return toBuildExplanation({ build, explanation: updated });
}

export async function deleteChangeExplanation(input: {
  build: Build;
  explanation: ChangeExplanation;
}): Promise<BuildExplanation> {
  const { build } = input;
  const explanation = await input.explanation.$fetchGraph("explainedDiffs");
  await explanation.$query().delete();
  await publishExplanationsChange(build.id);
  return toBuildExplanation({ build, explanation });
}

async function insertExplainedDiffs(input: {
  explanation: ChangeExplanation;
  screenshotDiffIds: string[];
  trx: TransactionOrKnex;
}): Promise<void> {
  const { explanation, screenshotDiffIds, trx } = input;
  await ChangeExplanationDiff.query(trx).insert(
    screenshotDiffIds.map((screenshotDiffId) => ({
      changeExplanationId: explanation.id,
      screenshotDiffId,
    })),
  );
}

/**
 * The diffs an explanation covers, from the ids an agent sent. They must be
 * changes to review of the build: explaining an unchanged snapshot, or another
 * build's, would silently leave a change without its explanation.
 */
async function resolveExplainedDiffIds(input: {
  build: Build;
  screenshotDiffIds: string[];
}): Promise<string[]> {
  const { build } = input;
  const requestedIds = [...new Set(input.screenshotDiffIds)];
  const reviewableIds = new Set(await getBuildReviewableDiffIds(build));
  const parentIds = await getParentDiffIds({
    build,
    screenshotDiffIds: requestedIds.filter((id) => !reviewableIds.has(id)),
  });

  const explainedIds = new Set<string>();
  const invalidIds: string[] = [];
  for (const requestedId of requestedIds) {
    const id = parentIds.get(requestedId) ?? requestedId;
    if (reviewableIds.has(id)) {
      explainedIds.add(id);
    } else {
      invalidIds.push(requestedId);
    }
  }

  if (invalidIds.length > 0) {
    throw createInvalidDiffIdsError({
      problem: `Some screenshot diffs are not added, changed or removed snapshots of build ${build.number}`,
      invalidIds,
    });
  }

  return [...explainedIds];
}

/**
 * The diff of the screenshot each ARIA snapshot is attached to, by the id of
 * the ARIA snapshot's own diff: people review the two as one.
 */
async function getParentDiffIds(input: {
  build: Build;
  screenshotDiffIds: string[];
}): Promise<Map<string, string>> {
  const { build } = input;
  const ids = input.screenshotDiffIds.filter(isValidPgBigInt);
  if (ids.length === 0) {
    return new Map();
  }
  const children = await ScreenshotDiff.query()
    .select("screenshot_diffs.id", "compareScreenshot.parentName")
    .joinRelated("compareScreenshot")
    .where("screenshot_diffs.buildId", build.id)
    .whereIn("screenshot_diffs.id", ids)
    .whereNotNull("compareScreenshot.parentName")
    .castTo<{ id: string; parentName: string }[]>();
  if (children.length === 0) {
    return new Map();
  }
  const parents = await ScreenshotDiff.query()
    .select("screenshot_diffs.id", "compareScreenshot.name")
    .joinRelated("compareScreenshot")
    .where("screenshot_diffs.buildId", build.id)
    .whereNull("compareScreenshot.parentName")
    .whereIn(
      "compareScreenshot.name",
      children.map((child) => child.parentName),
    )
    .castTo<{ id: string; name: string }[]>();
  const parentIdByName = new Map(
    parents.map((parent) => [parent.name, parent.id]),
  );
  return new Map(
    children.flatMap((child) => {
      const parentId = parentIdByName.get(child.parentName);
      return parentId ? [[child.id, parentId]] : [];
    }),
  );
}
