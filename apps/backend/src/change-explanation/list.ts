import { invariant } from "@argos/util/invariant";
import type { WithGraphModel } from "objection";

import { getBuildReviewableDiffIds } from "@/build/approval";
import {
  findIdenticalChanges,
  selectChangeKeyRows,
  type ChangeKeyRow,
} from "@/build/change-key";
import {
  queryPreviousBuildsWithChanges,
  type LineageArgs,
} from "@/build/lineage";
import { ChangeExplanation, type Build } from "@/database/models";
import { CHANGE_EXPLANATION_VERDICTS } from "@/database/models/ChangeExplanation";

/** An explanation, as it applies to one build. */
export type BuildExplanation = {
  explanation: ChangeExplanation;
  /** Number of the build it was written on, an earlier one when carried over. */
  buildNumber: number;
  /** The diffs it covers in this build, whichever build it was written on. */
  screenshotDiffIds: string[];
};

export type BuildExplanations = {
  items: BuildExplanation[];
  /**
   * The changes to review that no explanation covers. Empty when nothing was
   * explained: most builds have no explanations, and nothing is missing there.
   */
  unexplainedDiffIds: string[];
};

/**
 * The explanations of a build's changes to review: the ones written on it,
 * then, for each change they leave out, the ones the latest earlier build of
 * its lineage has for an identical change.
 */
export async function getBuildExplanations(
  args: LineageArgs,
): Promise<BuildExplanations> {
  const { build } = args;
  const [own, previous] = await Promise.all([
    getOwnExplanations(build),
    getPreviousExplanations(args),
  ]);
  if (own.length === 0 && previous.length === 0) {
    return { items: [], unexplainedDiffIds: [] };
  }

  const reviewableDiffIds = await getBuildReviewableDiffIds(build);
  const unexplained = new Set(reviewableDiffIds);
  const items = [own, previous].flatMap((explanations) => {
    const covered = explanations.flatMap((item) => {
      const screenshotDiffIds = item.screenshotDiffIds.filter((id) =>
        unexplained.has(id),
      );
      return screenshotDiffIds.length > 0
        ? [{ ...item, screenshotDiffIds }]
        : [];
    });
    for (const id of covered.flatMap((item) => item.screenshotDiffIds)) {
      unexplained.delete(id);
    }
    return covered;
  });

  return {
    items: items.sort(
      (a, b) =>
        CHANGE_EXPLANATION_VERDICTS.indexOf(a.explanation.verdict) -
          CHANGE_EXPLANATION_VERDICTS.indexOf(b.explanation.verdict) ||
        Number(a.explanation.id) - Number(b.explanation.id),
    ),
    unexplainedDiffIds: [...unexplained],
  };
}

/** An explanation as it was written on `build`, its `explainedDiffs` loaded. */
export function toBuildExplanation(input: {
  build: Build;
  explanation: WithGraphModel<ChangeExplanation, "explainedDiffs">;
}): BuildExplanation {
  const { build, explanation } = input;
  return {
    explanation,
    buildNumber: build.number,
    screenshotDiffIds: explanation.explainedDiffs.map(
      (diff) => diff.screenshotDiffId,
    ),
  };
}

async function getOwnExplanations(build: Build): Promise<BuildExplanation[]> {
  const explanations = await ChangeExplanation.query()
    .where("buildId", build.id)
    .withGraphFetched("explainedDiffs");
  return explanations.map((explanation) =>
    toBuildExplanation({ build, explanation }),
  );
}

type ExplainedChange = ChangeKeyRow & {
  explanationId: string;
  buildNumber: number;
};

/** What the latest earlier build says of each change identical to its own. */
async function getPreviousExplanations(
  args: LineageArgs,
): Promise<BuildExplanation[]> {
  const { build, compareBucket } = args;

  if (build.conclusion !== "changes-detected" || !compareBucket.branch) {
    return [];
  }

  const changes = await selectChangeKeyRows()
    .join(
      "change_explanation_diffs",
      "change_explanation_diffs.screenshotDiffId",
      "screenshot_diffs.id",
    )
    .join(
      "change_explanations",
      "change_explanations.id",
      "change_explanation_diffs.changeExplanationId",
    )
    .join("builds", "builds.id", "change_explanations.buildId")
    .select(
      "change_explanations.id as explanationId",
      "builds.number as buildNumber",
    )
    .whereIn(
      "change_explanations.buildId",
      queryPreviousBuildsWithChanges(args).select("builds.id"),
    )
    .castTo<ExplainedChange[]>();

  const coverage = new Map<
    string,
    { buildNumber: number; screenshotDiffIds: string[] }
  >();
  for (const identical of await findIdenticalChanges({ build, changes })) {
    // An agent looks at a build again when it changes: what it said last
    // replaces what it said before.
    const buildNumber = Math.max(
      ...identical.changes.map((change) => change.buildNumber),
    );
    const explanationIds = new Set(
      identical.changes
        .filter((change) => change.buildNumber === buildNumber)
        .map((change) => change.explanationId),
    );
    for (const id of explanationIds) {
      const covered = coverage.get(id) ?? {
        buildNumber,
        screenshotDiffIds: [],
      };
      covered.screenshotDiffIds.push(identical.screenshotDiffId);
      coverage.set(id, covered);
    }
  }

  if (coverage.size === 0) {
    return [];
  }

  const explanations = await ChangeExplanation.query().findByIds([
    ...coverage.keys(),
  ]);
  return explanations.map((explanation) => {
    const covered = coverage.get(explanation.id);
    invariant(covered, "Fetched an explanation that covers no change");
    return { explanation, ...covered };
  });
}
