import { invariant } from "@argos/util/invariant";

import { ChangeExplanationVerdict } from "@/gql/graphql";
import { Button } from "@/ui/Button";
import { Panel, PanelHeader, PanelTitle } from "@/ui/Panel";
import { formatCount } from "@/util/intl";

import type { Diff } from "../BuildDiffState";
import {
  useAcknowledgeMarkedDiff,
  useBuildReviewAPI,
} from "../BuildReviewState";
import { EvaluationStatus } from "../EvaluationStatus";
import {
  ExplanationAuthor,
  ExplanationReason,
  ExplanationVerdictChip,
} from "./ExplanationParts";
import {
  useGetChangesReview,
  useGetExplanationSourceHref,
  type BuildExplanation,
  type ExplainedBuild,
} from "./explanations";

type SnapshotExplanationSectionProps = {
  build: ExplainedBuild;
  diff: Diff;
  repoUrl: string | null;
};

/** Why the snapshot in view changed, as it was explained. */
export function SnapshotExplanationSection(
  props: SnapshotExplanationSectionProps,
) {
  const { build, diff } = props;
  const { items, unexplainedDiffIds } = build.explanations;
  if (items.length === 0) {
    return null;
  }
  if (unexplainedDiffIds.includes(diff.id)) {
    return <UnexplainedCard />;
  }
  return <ConnectedExplanationCards {...props} />;
}

function ConnectedExplanationCards(props: SnapshotExplanationSectionProps) {
  const { build, diff, repoUrl } = props;
  const getSourceHref = useGetExplanationSourceHref(build);
  const getReview = useGetChangesReview(build);
  const reviewAPI = useBuildReviewAPI();
  const [checkIsPending, acknowledge] = useAcknowledgeMarkedDiff({
    resolveNextDiffOnAck: true,
  });

  const approve = (diffIds: string[]) => {
    if (checkIsPending()) {
      return;
    }
    invariant(reviewAPI, "A build under review has a review state");
    reviewAPI.markDiffs(diffIds, EvaluationStatus.Accepted);
    acknowledge();
  };

  return build.explanations.items
    .filter((item) => item.screenshotDiffIds.includes(diff.id))
    .map((item) => (
      <ExplanationCard
        key={item.explanation.id}
        item={item}
        sourceHref={getSourceHref(item)}
        pendingDiffIds={getReview(item.screenshotDiffIds)?.pendingDiffIds ?? []}
        onApprove={approve}
        repoUrl={repoUrl}
      />
    ));
}

export function ExplanationCard(props: {
  item: BuildExplanation;
  sourceHref: string | null;
  /** The covered changes the viewer has yet to review. */
  pendingDiffIds: string[];
  onApprove: (diffIds: string[]) => void;
  repoUrl: string | null;
}) {
  const { item, sourceHref, pendingDiffIds, onApprove, repoUrl } = props;
  const { verdict, reason } = item.explanation;
  // One change is approved with the button under the snapshot.
  const canApproveTogether =
    verdict === ChangeExplanationVerdict.Expected && pendingDiffIds.length > 1;
  return (
    <Panel>
      <PanelHeader>
        <PanelTitle>Explanation</PanelTitle>
        <ExplanationVerdictChip verdict={verdict} />
      </PanelHeader>
      <div className="flex flex-col gap-2 px-4">
        <ExplanationReason reason={reason} repoUrl={repoUrl} />
        <ExplanationAuthor item={item} sourceHref={sourceHref} />
        {canApproveTogether ? (
          <Button
            variant="secondary"
            size="small"
            className="mt-1 justify-center"
            onClick={() => onApprove(pendingDiffIds)}
          >
            Approve {formatCount(pendingDiffIds.length, "change")}
          </Button>
        ) : null}
      </div>
    </Panel>
  );
}

export function UnexplainedCard() {
  return (
    <Panel>
      <PanelHeader className="mb-2">
        <PanelTitle>Explanation</PanelTitle>
      </PanelHeader>
      <p className="text-low px-4 text-xs">This change has no explanation.</p>
    </Panel>
  );
}
