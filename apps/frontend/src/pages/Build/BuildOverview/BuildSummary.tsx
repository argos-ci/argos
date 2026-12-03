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

function useBrowseAction(build: Build) {
  const { stats } = useBuildDiffState();
  const hasFailures = Boolean(stats?.failure);
  const canReview = useCanReviewBuild(build);
  // Offer to start a review only when the viewer can review the build, hasn't
  // reviewed it yet, and there are no failing tests (which take precedence:
  // browse them rather than push a review CTA).
  const canStartReview =
    canReview && !build.viewerHasSubmittedReview && !hasFailures;
  const goToFirstDiff = useGoToNextDiff();
  const browse = () => goToFirstDiff();
  const label = (() => {
    if (canStartReview) {
      return "Start review";
    }
    return hasFailures ? "Browse test failures" : "Browse snapshots";
  })();
  return { label, canStartReview, browse };
}

/**
 * The overview's way into the snapshots on a phone, pinned under the page:
 * the one action of the screen stays under the thumb however long the page is.
 */
export function PhoneBrowseFooter(props: { build: Build }) {
  const { stats } = useBuildDiffState();
  const { label, canStartReview, browse } = useBrowseAction(props.build);
  const progression = useBuildReviewProgression();
  if (!stats?.total) {
    return null;
  }
  const showProgress =
    canStartReview && progression && progression.toReview.length > 0;
  return (
    // White and lifted off the tinted page: on the page's own color the bar
    // read as one more card, and its button was scrolled past.
    <div className="dark:bg-subtle border-t-thin relative z-10 flex shrink-0 flex-col gap-2.5 bg-white px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-6px_16px_-6px_rgb(0_0_0/0.12)]">
      {showProgress ? (
        <>
          <div className="text-low flex items-center justify-between gap-2 text-xs tabular-nums">
            <div>
              {progression.reviewed.length} / {progression.toReview.length}{" "}
              reviewed
            </div>
            <div>
              {stats.total} {stats.total === 1 ? "snapshot" : "snapshots"}
            </div>
          </div>
          <Progress
            scale="sm"
            value={progression.reviewed.length}
            min={0}
            max={progression.toReview.length}
          />
        </>
      ) : null}
      {/* Filled whatever it opens: it is the one action of the screen. */}
      <PhoneButton variant="primary" onClick={browse}>
        {label}
      </PhoneButton>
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
