import { invariant } from "@argos/util/invariant";

import { graphql, type DocumentType } from "@/gql";
import { ChangeExplanationVerdict } from "@/gql/graphql";

import { getBuildOverviewURL, useBuildParams } from "../BuildParams";
import { useCanReviewBuild } from "../BuildReviewability";
import { useGetDiffEvaluationStatus } from "../BuildReviewState";
import { EvaluationStatus } from "../EvaluationStatus";

const _BuildFragment = graphql(`
  fragment BuildExplanations_Build on Build {
    id
    number
    ...BuildReviewability_Build
    explanations {
      items {
        buildNumber
        screenshotDiffIds
        explanation {
          id
          createdAt
          verdict
          reason
          agent {
            id
            name
          }
          user {
            ...UserCard_user
          }
        }
      }
      unexplainedDiffIds
    }
  }
`);

export type ExplainedBuild = DocumentType<typeof _BuildFragment>;
export type BuildExplanation = ExplainedBuild["explanations"]["items"][number];

/**
 * Arrange explanations for a reviewer: what needs a look, the changes nobody
 * explained (null), then what was explained as expected.
 */
export function arrangeExplanations<Item>(
  items: readonly Item[],
  getVerdict: (item: Item) => ChangeExplanationVerdict,
): (Item | null)[] {
  const checkIsExpected = (item: Item) =>
    getVerdict(item) === ChangeExplanationVerdict.Expected;
  return [
    ...items.filter((item) => !checkIsExpected(item)),
    null,
    ...items.filter(checkIsExpected),
  ];
}

/**
 * Get the URL of the earlier build an explanation carried over from, null when
 * it was written on `build`.
 */
export function useGetExplanationSourceHref(
  build: ExplainedBuild,
): (item: BuildExplanation) => string | null {
  const params = useBuildParams();
  invariant(params, "The URL of the build page names no build");
  return ({ buildNumber }) =>
    buildNumber === build.number
      ? null
      : getBuildOverviewURL({ ...params, buildNumber });
}

/** Where the viewer's review of a set of changes stands. */
export type ChangesReview = {
  pendingDiffIds: string[];
  hasRejection: boolean;
};

/**
 * Get where the viewer's review of a set of changes stands, or null when they
 * can't review the build.
 */
export function useGetChangesReview(
  build: ExplainedBuild,
): (diffIds: string[]) => ChangesReview | null {
  const canReview = useCanReviewBuild(build);
  const getDiffStatus = useGetDiffEvaluationStatus();
  return (diffIds) => {
    if (!canReview || !getDiffStatus) {
      return null;
    }
    const statuses = diffIds.map((id) => ({ id, status: getDiffStatus(id) }));
    return {
      pendingDiffIds: statuses
        .filter(({ status }) => status === EvaluationStatus.Pending)
        .map(({ id }) => id),
      hasRejection: statuses.some(
        ({ status }) => status === EvaluationStatus.Rejected,
      ),
    };
  };
}
