import React, { useMemo } from "react";

import { useIsPhoneLayout } from "@/containers/Build/PhoneLayout";
import { DocumentType, graphql } from "@/gql";
import { BuildType } from "@/gql/graphql";
import { Button } from "@/ui/Button";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { Progress } from "@/ui/Progress";
import { ShortcutHint } from "@/ui/ShortcutHint";

import { useBuildDiffState, useGoToNextDiff } from "../BuildDiffState";
import { useCanReviewBuild } from "../BuildReviewability";
import { useReviewDialog } from "../BuildReviewDialog";
import { getBrowserVersionChanges } from "../metadata/browser/browserVersionChange";
import { PhoneButton } from "../phone/PhoneUI";
import { useBuildReviewProgression } from "../ReviewProgressBadge";
import { BrowserVersionNotice } from "./BrowserVersionNotice";
import { BuildSummaryDescription } from "./BuildSummaryDescription";
import { ChangeSummary } from "./ChangeSummary";
import { OrphanNextSteps } from "./OrphanNextSteps";
import { SummaryBuildTitle } from "./SummaryBuildTitle";

const _BuildFragment = graphql(`
  fragment BuildSummary_Build on Build {
    type
    mode
    viewerHasSubmittedReview
    stats {
      total
    }
    ...SummaryBuildTitle_Build
    ...BuildSummaryDescription_Build
    ...ChangeSummary_Build
    ...OrphanNextSteps_Build
    ...BuildReviewability_Build
  }
`);

type Build = DocumentType<typeof _BuildFragment>;

/** What the overview's main button does, and Enter with it. */
export function useBrowseAction(build: Build) {
  const { stats, diffs, setActiveDiff } = useBuildDiffState();
  const hasFailures = Boolean(stats?.failure);
  const canReview = useCanReviewBuild(build);
  const progression = useBuildReviewProgression();
  // Offer to review only when the viewer can review the build, hasn't
  // reviewed it yet, and there are no failing tests (which take precedence:
  // browse them rather than push a review CTA).
  const canStartReview =
    canReview && !build.viewerHasSubmittedReview && !hasFailures;
  const goToFirstDiff = useGoToNextDiff();
  // A review under way is picked up where it stopped, at the first snapshot
  // of the list still waiting for its verdict. The label holds before the
  // first verdict as well as after it, so it does not change in between.
  const resumeAt =
    canStartReview && progression && progression.reviewed.length > 0
      ? (diffs.find(
          (diff) =>
            progression.toReview.includes(diff) &&
            !progression.reviewed.includes(diff),
        ) ?? null)
      : null;
  const browse = () => {
    if (resumeAt) {
      setActiveDiff(resumeAt, true);
    } else {
      goToFirstDiff();
    }
  };
  const label = (() => {
    if (canStartReview) {
      return "Review changes";
    }
    return hasFailures ? "Browse test failures" : "Browse snapshots";
  })();
  return { label, canStartReview, browse };
}

/**
 * The overview's two actions on a phone, pinned under the page so they stay
 * under the thumb however long it is: into the snapshots, and the review's
 * verdict. The build is seen as a whole here, so this is where it is ruled on
 * without going through every snapshot.
 */
export function PhoneBrowseFooter(props: { build: Build }) {
  const { build } = props;
  const { stats } = useBuildDiffState();
  const { label, canStartReview, browse } = useBrowseAction(build);
  const canReview = useCanReviewBuild(build);
  const reviewDialog = useReviewDialog();
  const progression = useBuildReviewProgression();
  if (!stats?.total) {
    return null;
  }
  const toReview = progression?.toReview.length ?? 0;
  const reviewed = progression?.reviewed.length ?? 0;
  const showProgress = canStartReview && progression && toReview > 0;
  const canSubmit = canReview && !build.viewerHasSubmittedReview;
  // Once every snapshot has its verdict, submitting is what is left to do.
  const submitFirst = canSubmit && toReview > 0 && reviewed === toReview;
  return (
    // White and lifted off the tinted page: on the page's own color the bar
    // read as one more card, and its button was scrolled past.
    <div className="dark:bg-subtle border-t-thin relative z-10 flex shrink-0 flex-col gap-2.5 bg-white px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-6px_16px_-6px_rgb(0_0_0/0.12)]">
      {showProgress ? (
        <>
          <div className="text-low flex items-center justify-between gap-2 text-xs tabular-nums">
            <div>
              {reviewed} / {toReview} reviewed
            </div>
            <div>
              {stats.total} {stats.total === 1 ? "snapshot" : "snapshots"}
            </div>
          </div>
          <Progress scale="sm" value={reviewed} min={0} max={toReview} />
        </>
      ) : null}
      <div className="flex gap-2">
        {canSubmit ? (
          <PhoneButton
            variant={submitFirst ? "primary" : "plain"}
            className="min-w-0 flex-1 px-2! whitespace-nowrap"
            onClick={() => reviewDialog.show()}
          >
            Submit review
          </PhoneButton>
        ) : null}
        {/* Filled whatever it opens, until submitting takes over. */}
        <PhoneButton
          variant={submitFirst ? "plain" : "primary"}
          className="min-w-0 flex-1 px-2! whitespace-nowrap"
          onClick={browse}
        >
          {/* Nothing is left to start once every snapshot has its verdict. */}
          {submitFirst ? "Browse snapshots" : label}
        </PhoneButton>
      </div>
    </div>
  );
}

function BrowseSnapshotSection(props: { build: Build }) {
  const { label, canStartReview, browse } = useBrowseAction(props.build);

  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
      {/* The shortcut sits in the tooltip rather than inside the button: a key
          drawn on the button's own fill reads as a control nested in a
          control, and it is the same hint the row beside it already gives. */}
      <HotkeyTooltip description={label} keys={["↵"]}>
        <Button
          variant={canStartReview ? "primary" : "secondary"}
          onClick={browse}
        >
          {label}
        </Button>
      </HotkeyTooltip>
      {canStartReview && (
        <div className="text-low flex items-center gap-4 text-xs">
          <ShortcutHint keys={["↓", "↑"]}>Navigate</ShortcutHint>
          <ShortcutHint keys={["y"]}>Approve</ShortcutHint>
          <ShortcutHint keys={["n"]}>Reject</ShortcutHint>
          <ShortcutHint keys={["?"]}>Shortcuts</ShortcutHint>
        </div>
      )}
    </div>
  );
}

export function BuildSummary(props: { build: Build }) {
  const { build } = props;
  const { stats, allDiffs } = useBuildDiffState();
  const hasFailures = Boolean(stats?.failure);
  const canReview = useCanReviewBuild(build);
  const browserVersionChanges = useMemo(
    () => getBrowserVersionChanges(allDiffs),
    [allDiffs],
  );
  // Failing tests take precedence over the visual review, so the change summary
  // steps aside for the failure-focused description.
  const showReviewInsights = canReview && !hasFailures;
  const isOrphan = build.type === BuildType.Orphan;
  const hasSnapshots = (stats?.total ?? 0) > 0;
  const isPhone = useIsPhoneLayout();

  return (
    <section className="flex flex-col gap-6 pt-4">
      <div className="flex flex-col">
        <SummaryBuildTitle build={build} hasFailures={hasFailures} />
        <BuildSummaryDescription build={build} canReview={canReview} />
      </div>
      {showReviewInsights && (
        <>
          <BrowserVersionNotice changes={browserVersionChanges} />
          <ChangeSummary build={build} />
        </>
      )}
      {isOrphan && <OrphanNextSteps build={build} />}
      {hasSnapshots && !isPhone && <BrowseSnapshotSection build={build} />}
    </section>
  );
}
