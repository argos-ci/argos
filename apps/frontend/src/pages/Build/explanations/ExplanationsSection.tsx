import { useMemo, type ComponentProps } from "react";
import { invariant } from "@argos/util/invariant";
import { MessageSquareTextIcon, ThumbsUpIcon } from "lucide-react";

import { ChangeExplanationVerdict } from "@/gql/graphql";
import { Button } from "@/ui/Button";
import { Chip } from "@/ui/Chip";
import { Panel, PanelHeader, PanelTitle } from "@/ui/Panel";
import { Tooltip } from "@/ui/Tooltip";
import { formatCount } from "@/util/intl";

import { useBuildDiffState, type Diff } from "../BuildDiffState";
import {
  useAcknowledgeMarkedDiff,
  useBuildReviewAPI,
} from "../BuildReviewState";
import { EvaluationStatus } from "../EvaluationStatus";
import { ScreenshotDiffThumbnail } from "../sidebar/ScreenshotDiffThumbnail";
import {
  ExplanationAuthor,
  ExplanationReason,
  ExplanationVerdictChip,
} from "./ExplanationParts";
import {
  useGetChangesReview,
  useGetExplanationSourceHref,
  type BuildExplanation,
  type ChangesReview,
  type ExplainedBuild,
} from "./explanations";

type ExplanationsSectionProps = {
  build: ExplainedBuild;
  repoUrl: string | null;
};

/**
 * Why the build's changes happened, one entry per cause, what needs a look
 * first. Changes explained as expected can be approved from here.
 */
export function ExplanationsSection(props: ExplanationsSectionProps) {
  // Most builds have none, and those skip going through all their snapshots.
  if (props.build.explanations.items.length === 0) {
    return null;
  }
  return <ConnectedExplanationsCard {...props} />;
}

function ConnectedExplanationsCard(props: ExplanationsSectionProps) {
  const { build, repoUrl } = props;
  const { allDiffs, setActiveDiff } = useBuildDiffState();
  const getSourceHref = useGetExplanationSourceHref(build);
  const getReview = useGetChangesReview(build);
  const reviewAPI = useBuildReviewAPI();
  const [checkIsPending, acknowledge] = useAcknowledgeMarkedDiff({
    stayOnPage: true,
  });
  const diffsById = useMemo(
    () => new Map(allDiffs.map((diff) => [diff.id, diff])),
    [allDiffs],
  );
  const { items, unexplainedDiffIds } = build.explanations;

  const approve = (diffIds: string[]) => {
    if (checkIsPending()) {
      return;
    }
    invariant(reviewAPI, "A build under review has a review state");
    reviewAPI.markDiffs(diffIds, EvaluationStatus.Accepted);
    acknowledge();
  };

  const getChangesProps = (diffIds: string[]): ChangesProps => ({
    diffs: diffIds.map((id) => ({ id, diff: diffsById.get(id) ?? null })),
    review: getReview(diffIds),
    onOpen: (diffId) => {
      const diff = diffsById.get(diffId);
      invariant(diff, "Only a loaded snapshot can be opened");
      setActiveDiff(diff, true);
    },
  });

  return (
    <ExplanationsCard
      explanations={items.map((item) => ({
        item,
        sourceHref: getSourceHref(item),
        changes: getChangesProps(item.screenshotDiffIds),
      }))}
      unexplained={
        unexplainedDiffIds.length > 0
          ? getChangesProps(unexplainedDiffIds)
          : null
      }
      onApprove={approve}
      repoUrl={repoUrl}
    />
  );
}

type ExplanationEntry = {
  item: BuildExplanation;
  sourceHref: string | null;
  changes: ChangesProps;
};

export function ExplanationsCard(props: {
  explanations: ExplanationEntry[];
  unexplained: ChangesProps | null;
  onApprove: (diffIds: string[]) => void;
  repoUrl: string | null;
}) {
  const { explanations, unexplained, onApprove, repoUrl } = props;
  const { expected = [], toLookAt = [] } = Object.groupBy(
    explanations,
    ({ item }) =>
      item.explanation.verdict === ChangeExplanationVerdict.Expected
        ? "expected"
        : "toLookAt",
  );
  return (
    <Panel elevation={0} className="pb-1!">
      <PanelHeader className="mb-1">
        <PanelTitle icon={MessageSquareTextIcon}>Explanations</PanelTitle>
      </PanelHeader>
      <ul className="divide-y-thin flex flex-col px-4">
        {toLookAt.map((entry) => (
          <ExplanationRow
            key={entry.item.explanation.id}
            {...entry}
            onApprove={null}
            repoUrl={repoUrl}
          />
        ))}
        {unexplained ? (
          <ChangesRow
            title={
              <span className="text-sm">
                {formatCount(unexplained.diffs.length, "change")}{" "}
                {unexplained.diffs.length === 1 ? "has" : "have"} no explanation
              </span>
            }
            changes={unexplained}
            onApprove={null}
          />
        ) : null}
        {expected.map((entry) => (
          <ExplanationRow
            key={entry.item.explanation.id}
            {...entry}
            onApprove={onApprove}
            repoUrl={repoUrl}
          />
        ))}
      </ul>
    </Panel>
  );
}

function ExplanationRow(
  props: ExplanationEntry & {
    onApprove: ((diffIds: string[]) => void) | null;
    repoUrl: string | null;
  },
) {
  const { item, sourceHref, changes, onApprove, repoUrl } = props;
  const { verdict, reason } = item.explanation;
  return (
    <ChangesRow
      title={
        <>
          <ExplanationVerdictChip verdict={verdict} />
          <span className="text-low text-xs">
            {formatCount(changes.diffs.length, "change")}
          </span>
        </>
      }
      changes={changes}
      onApprove={onApprove}
    >
      <ExplanationReason reason={reason} repoUrl={repoUrl} />
      <ExplanationAuthor item={item} sourceHref={sourceHref} />
    </ChangesRow>
  );
}

type ChangesProps = {
  diffs: {
    id: string;
    /** Null until the snapshot has loaded. */
    diff:
      | (Pick<Diff, "name"> &
          ComponentProps<typeof ScreenshotDiffThumbnail>["screenshotDiff"])
      | null;
  }[];
  /** Null when the viewer can't review the build. */
  review: ChangesReview | null;
  /** Opens a snapshot that has loaded. */
  onOpen: (diffId: string) => void;
};

function ChangesRow(props: {
  title: React.ReactNode;
  children?: React.ReactNode;
  changes: ChangesProps;
  /** Approves the changes together. Null when they need a look one by one. */
  onApprove: ((diffIds: string[]) => void) | null;
}) {
  const { title, children, changes, onApprove } = props;
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <div className="flex items-center gap-2">{title}</div>
        <ReviewAction changes={changes} onApprove={onApprove} />
      </div>
      {children}
      <DiffThumbnails changes={changes} />
    </li>
  );
}

function ReviewAction(props: {
  changes: ChangesProps;
  onApprove: ((diffIds: string[]) => void) | null;
}) {
  const { changes, onApprove } = props;
  const { review, diffs, onOpen } = changes;
  if (!review) {
    return null;
  }
  const { pendingDiffIds, hasRejection } = review;
  if (pendingDiffIds.length === 0) {
    return hasRejection ? (
      <Chip scale="xs" color="neutral">
        Reviewed
      </Chip>
    ) : (
      <Chip scale="xs" color="success" icon={ThumbsUpIcon}>
        Approved
      </Chip>
    );
  }
  const changesLabel =
    pendingDiffIds.length === 1
      ? "change"
      : formatCount(pendingDiffIds.length, "change");
  if (onApprove) {
    return (
      <Button
        variant="secondary"
        size="small"
        onClick={() => onApprove(pendingDiffIds)}
      >
        Approve {changesLabel}
      </Button>
    );
  }
  const pending = new Set(pendingDiffIds);
  const firstPending = diffs.find(({ id, diff }) => diff && pending.has(id));
  return (
    <Button
      variant="secondary"
      size="small"
      disabled={!firstPending}
      onClick={() => {
        if (firstPending) {
          onOpen(firstPending.id);
        }
      }}
    >
      Review {changesLabel}
    </Button>
  );
}

const MAX_THUMBNAILS = 8;

function DiffThumbnails(props: { changes: ChangesProps }) {
  const { diffs, onOpen } = props.changes;
  // The last tile counts the rest, so it never stands for a single snapshot.
  const visibleDiffs =
    diffs.length > MAX_THUMBNAILS ? diffs.slice(0, MAX_THUMBNAILS - 1) : diffs;
  const hiddenCount = diffs.length - visibleDiffs.length;
  return (
    <div className="mt-1 flex flex-wrap gap-2">
      {visibleDiffs.map(({ id, diff }) =>
        diff ? (
          <Tooltip key={id} content={diff.name}>
            <button
              type="button"
              aria-label={`Open ${diff.name}`}
              className="focus-ring cursor-default rounded-sm transition hover:opacity-80"
              onClick={() => onOpen(id)}
            >
              <ScreenshotDiffThumbnail
                screenshotDiff={diff}
                className="h-12 w-16 [&_img]:object-top"
                iconClassName="h-12 w-16 rounded-sm border p-3"
                fit="cover"
              />
            </button>
          </Tooltip>
        ) : (
          <div key={id} className="bg-ui h-12 w-16 rounded-sm" />
        ),
      )}
      {hiddenCount > 0 ? (
        <div className="text-low bg-ui flex h-12 w-16 items-center justify-center rounded-sm text-xs tabular-nums">
          +{hiddenCount}
        </div>
      ) : null}
    </div>
  );
}
