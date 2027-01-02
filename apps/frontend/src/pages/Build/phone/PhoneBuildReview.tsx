import { startTransition, use, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { useAtomValue } from "jotai";
import {
  ChevronLeftIcon,
  FlagIcon,
  FlagOffIcon,
  InfoIcon,
  SearchIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react";
import { Link } from "react-router";

import { BuildDiffDetail } from "@/containers/Build/BuildDiffDetail";
import {
  checkCanCommentOnDiff,
  checkDiffHasChangesOverlay,
} from "@/containers/Build/BuildDiffDetailToolbar";
import {
  getDiffGroupDefinition,
  getDiffStatusGroup,
} from "@/containers/Build/BuildDiffGroup";
import {
  BUILD_SIDE_LABELS,
  buildViewModeAtom,
  checkDiffCanBeBlended,
  getDiffSoleSide,
  getDiffViewMode,
} from "@/containers/Build/BuildViewMode";
import { CommentsEnabledContext } from "@/containers/Build/CommentsContext";
import {
  PhoneCommentToolButton,
  PhoneHoldSideButton,
  PhoneNextChangeButton,
  PhoneOverlayToggle,
  PhoneSideMenu,
  PhoneViewerStage,
} from "@/containers/Build/PhoneViewerControls";
import { BuildStatusChip } from "@/containers/BuildStatusChip";
import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import { DocumentType, graphql } from "@/gql";
import {
  BuildType,
  ProjectPermission,
  ScreenshotDiffStatus,
} from "@/gql/graphql";
import { BottomSheet } from "@/ui/BottomSheet";
import {
  PhoneButton,
  PhoneDock,
  PhoneIconButton,
  PhoneSheetTabList,
  phoneSheetPanelClassName,
  PhoneTitle,
  PhoneTitleBar,
  SheetHeader,
} from "@/ui/PhoneUI";
import { Progress } from "@/ui/Progress";
import { TabPanel, Tabs } from "@/ui/Tab";

import { useProjectParams } from "../../Project/ProjectParams";
import { getTestURL } from "../../Test/TestParams";
import { BuildDiffList } from "../BuildDiffList";
import {
  checkDiffCanBeReviewed,
  useBuildDiffState,
  useGoToBuildOverview,
  useGoToNextDiff,
  useGoToPreviousDiff,
  useHasNextDiff,
  useHasPreviousDiff,
  useSearchModeState,
  useSearchState,
  type Diff,
} from "../BuildDiffState";
import { BuildInfos } from "../BuildInfos";
import type { BuildParams } from "../BuildParams";
import { useBuildReviewability } from "../BuildReviewability";
import { BuildReviewForm } from "../BuildReviewForm";
import { EvaluationStatus } from "../EvaluationStatus";
import { SnapshotExplanationSection } from "../explanations/SnapshotExplanationSection";
import { FilterButton } from "../metadata/filters/FilterButton";
import { FilterChips } from "../metadata/filters/FilterChips";
import { resolveDiffMetadata } from "../metadata/utils";
import { VariantSwitchers } from "../metadata/variants/VariantSwitchers";
import { checkBuildStatusCanBeReviewed } from "../ReviewCommentSubmitButton";
import { type BuildReviewProgression } from "../ReviewProgressBadge";
import { ScreenshotIgnoreButton } from "../ScreenshotActionsToolbar";
import { DescriptionSection } from "../sidebar/DescriptionSection";
import { MetadataSection } from "../sidebar/MetadataSection";
import { ReviewActivitySection } from "../sidebar/ReviewActivitySection";
import { ReviewersSection } from "../sidebar/ReviewersSection";
import { TestActivitySection } from "../sidebar/TestActivitySection";
import { TestChangeSection } from "../sidebar/TestChangeSection";
import { TestInsightsSection } from "../sidebar/TestInsightsSection";
import { useEvaluationToggle } from "../TrackButtons";
import { SnapshotStatusChip } from "./SnapshotStatusChip";
import { useVerdictStamp, type Verdict } from "./VerdictStamp";

const _BuildFragment = graphql(`
  fragment PhoneBuildReview_Build on Build {
    ...BuildDiffDetail_Build
    ...BuildInfos_Build
    ...ReviewersSection_Build
    ...ReviewActivitySection_Build
    ...BuildStatusChip_Build
    ...BuildReviewability_Build
    ...BuildExplanations_Build
    type
    subset
    baseBranch
    branch
    deployment {
      id
      url
    }
    pullRequest {
      id
      merged
    }
  }
`);

const _ProjectFragment = graphql(`
  fragment PhoneBuildReview_Project on Project {
    permissions
    build(number: $buildNumber) {
      id
      status
      ...BuildReviewForm_Build
    }
  }
`);

type Build = DocumentType<typeof _BuildFragment>;
type Project = DocumentType<typeof _ProjectFragment>;

type Sheet = "list" | "details" | "review" | null;
type DetailsTab = "snapshot" | "build" | "activity";

/**
 * The review loop on a phone: the snapshot edge to edge, a dock under it with
 * what is pressed on every snapshot, and everything else (the list, the
 * details, the review form) in sheets that come up over it.
 */
export function PhoneBuildReview(props: {
  build: Build;
  project: Project;
  params: BuildParams;
  repoUrl: string | null;
}) {
  const { build, project, params, repoUrl } = props;
  const { activeDiff } = useBuildDiffState();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [detailsTab, setDetailsTab] = useState<DetailsTab>("snapshot");
  const [stamp, playStamp] = useVerdictStamp();
  const reviewability = useBuildReviewability(build);
  const progression = reviewability.reviewable
    ? reviewability.progression
    : null;

  const openDetails = (tab: DetailsTab) => {
    setDetailsTab(tab);
    setSheet("details");
  };
  const getSheetProps = (name: NonNullable<Sheet>) => ({
    open: sheet === name,
    onOpenChange: (open: boolean) => setSheet(open ? name : null),
  });
  const showVerdict = (verdict: Verdict) => {
    // A tick under the thumb where the phone can (not iOS Safari).
    if ("vibrate" in navigator) {
      navigator.vibrate(10);
    }
    playStamp(verdict);
  };

  return (
    <>
      <SnapshotBar
        diff={activeDiff}
        isSubsetBuild={build.subset}
        progression={progression}
        onOpenList={() => setSheet("list")}
        onOpenDetails={() => openDetails("snapshot")}
      />
      {activeDiff ? (
        <>
          <SnapshotStage build={build} diff={activeDiff}>
            {stamp}
          </SnapshotStage>
          <Dock
            diff={activeDiff}
            buildType={build.type ?? null}
            isSubsetBuild={build.subset}
            onVerdict={showVerdict}
          />
        </>
      ) : (
        <div className="bg-ui flex min-h-0 min-w-0 flex-1 flex-col">
          <BuildDiffDetail build={build} diff={null} />
        </div>
      )}
      <BottomSheet
        {...getSheetProps("list")}
        aria-label="Snapshots"
        detents={["large", "full"]}
      >
        <ListSheet
          progression={progression}
          canSubmit={checkCanSubmitReview(project)}
          onSubmitReview={() => setSheet("review")}
          onPick={() => setSheet(null)}
        />
      </BottomSheet>
      <BottomSheet
        {...getSheetProps("details")}
        aria-label="Details"
        detents={["large", "full"]}
      >
        {activeDiff ? (
          <DetailsSheet
            build={build}
            diff={activeDiff}
            params={params}
            repoUrl={repoUrl}
            tab={detailsTab}
            onTabChange={setDetailsTab}
          />
        ) : null}
      </BottomSheet>
      <BottomSheet {...getSheetProps("review")} aria-label="Submit your review">
        <SheetHeader title="Submit your review" />
        {project.build ? (
          <div className="min-h-0 overflow-y-auto">
            <BuildReviewForm
              build={project.build}
              onSubmitted={() => setSheet(null)}
              size="fluid"
            />
          </div>
        ) : null}
      </BottomSheet>
    </>
  );
}

/**
 * The snapshot on the shared stage: a button down each side moves to the
 * previous or next snapshot.
 */
function SnapshotStage(props: {
  build: Build;
  diff: Diff;
  /** Drawn over all of it: the verdict stamp. */
  children: ReactNode;
}) {
  const { build, diff } = props;
  const goToNextDiff = useGoToNextDiff();
  const hasNextDiff = useHasNextDiff();
  const goToPreviousDiff = useGoToPreviousDiff();
  const hasPreviousDiff = useHasPreviousDiff();
  const { viewMode, canBlend } = usePhoneViewMode(diff);
  return (
    <PhoneViewerStage
      leftGutter
      previous={
        hasPreviousDiff
          ? { label: "Previous snapshot", onPress: () => goToPreviousDiff() }
          : null
      }
      next={
        hasNextDiff
          ? { label: "Next snapshot", onPress: () => goToNextDiff() }
          : null
      }
      side={
        getDiffSoleSide(diff.status) ? (
          <SnapshotStatusChip
            status={diff.status}
            isSubsetBuild={build.subset}
          />
        ) : (
          <PhoneSideMenu
            viewMode={viewMode}
            canBlend={canBlend}
            labels={BUILD_SIDE_LABELS}
          />
        )
      }
      overlay={props.children}
    >
      <BuildDiffDetail build={build} diff={diff} />
    </PhoneViewerStage>
  );
}

function checkCanSubmitReview(project: Project): boolean {
  return Boolean(
    project.build &&
    checkBuildStatusCanBeReviewed(project.build.status) &&
    project.permissions.includes(ProjectPermission.Review),
  );
}

/** Touch height for the icon buttons borrowed from the desktop toolbars. */
const touchIconButtonsClassName =
  "**:data-[size=medium]:size-11 [&_button]:justify-center [&_svg]:size-5!";

/**
 * Says which snapshot is on screen and where it stands in the review, between
 * the way back to the overview and the door to what is known about it. The
 * name is the way to the others: pressing it opens the list.
 */
function SnapshotBar(props: {
  diff: Diff | null;
  isSubsetBuild: boolean;
  progression: BuildReviewProgression | null;
  onOpenList: () => void;
  onOpenDetails: () => void;
}) {
  const { diff, progression } = props;
  const goToBuildOverview = useGoToBuildOverview();
  return (
    <PhoneTitleBar
      leading={
        <PhoneIconButton
          ghost
          aria-label="Build overview"
          onClick={goToBuildOverview}
        >
          <ChevronLeftIcon />
        </PhoneIconButton>
      }
      trailing={
        diff ? (
          <PhoneIconButton
            ghost
            aria-label="Details"
            onClick={props.onOpenDetails}
          >
            <InfoIcon />
          </PhoneIconButton>
        ) : null
      }
    >
      {diff ? (
        <PhoneTitle
          title={diff.name}
          subtitle={
            <SnapshotStanding
              diff={diff}
              isSubsetBuild={props.isSubsetBuild}
              progression={progression}
            />
          }
          list={{ label: "open the snapshots list", onOpen: props.onOpenList }}
        />
      ) : null}
    </PhoneTitleBar>
  );
}

/**
 * Arms the comment tool: the next tap on the screenshot pins a comment there.
 * Reading the comments is the Details sheet's Activity tab.
 */
function CommentToolButton(props: { diff: Diff }) {
  const commentsEnabled = use(CommentsEnabledContext);
  const canReview = useProjectPermission(ProjectPermission.Review);
  if (!commentsEnabled || !canReview || !checkCanCommentOnDiff(props.diff)) {
    return null;
  }
  return <PhoneCommentToolButton />;
}

/**
 * The snapshot's name in the Details sheet, a link to its test when it has
 * one: the bar's own name opens the list.
 */
function SnapshotName(props: { diff: Diff }) {
  const { diff } = props;
  const params = useProjectParams();
  const testId = diff.test?.id;
  if (!testId || !params) {
    return diff.name;
  }
  return (
    <Link
      to={getTestURL({ ...params, testId }, { change: diff.change?.id })}
      aria-label={`${diff.name}, view snapshot history`}
      className="underline decoration-1 underline-offset-4"
    >
      {diff.name}
    </Link>
  );
}

function getViewportLabel(diff: Diff): string | null {
  const width = resolveDiffMetadata(diff)?.viewport?.width;
  return width ? `${width}px` : null;
}

function SnapshotStanding(props: {
  diff: Diff;
  isSubsetBuild: boolean;
  progression: BuildReviewProgression | null;
}) {
  const { diff, progression } = props;
  const group = getDiffStatusGroup(diff.status, {
    isSubsetBuild: props.isSubsetBuild,
  });
  const status =
    group === ScreenshotDiffStatus.Pending
      ? null
      : getDiffGroupDefinition(group).label;
  const index = progression
    ? progression.toReview.findIndex((item) => item.id === diff.id)
    : -1;
  const position =
    progression && index !== -1
      ? `${index + 1} of ${progression.toReview.length} to review`
      : null;
  return [position, status, getViewportLabel(diff)].filter(Boolean).join(" · ");
}

/**
 * What is pressed on every snapshot, in the layout flow so it never covers
 * the picture, in the order a change is checked: step to it, look at it both
 * ways, then rule. The step is the widest: it is pressed the most.
 */
function Dock(props: {
  diff: Diff;
  buildType: BuildType | null;
  isSubsetBuild: boolean;
  onVerdict: (verdict: Verdict) => void;
}) {
  const { diff, buildType, isSubsetBuild } = props;
  const canBeReviewed =
    buildType !== BuildType.Reference &&
    checkDiffCanBeReviewed(diff.status, { isSubsetBuild });
  const hasChanges = checkDiffHasChangesOverlay(diff);
  const { viewMode } = usePhoneViewMode(diff);
  return (
    <PhoneDock>
      <CommentToolButton diff={diff} />
      {hasChanges ? <PhoneNextChangeButton /> : null}
      {hasChanges ? <PhoneOverlayToggle /> : null}
      {/* With a single picture, the other side has none to show. */}
      {getDiffSoleSide(diff.status) ? null : (
        <PhoneHoldSideButton viewMode={viewMode} />
      )}
      {hasChanges ? null : <div className="flex-1" />}
      <VerdictButtons
        diff={diff}
        disabled={!canBeReviewed}
        onVerdict={props.onVerdict}
      />
    </PhoneDock>
  );
}

function VerdictButtons(props: {
  diff: Diff;
  disabled: boolean;
  onVerdict: (verdict: Verdict) => void;
}) {
  const canReview = useProjectPermission(ProjectPermission.Review);
  if (!canReview) {
    return null;
  }
  return (
    <>
      <VerdictButton {...props} verdict={EvaluationStatus.Rejected} />
      <VerdictButton {...props} verdict={EvaluationStatus.Accepted} />
    </>
  );
}

function VerdictButton(props: {
  diff: Diff;
  verdict: Verdict;
  disabled: boolean;
  onVerdict: (verdict: Verdict) => void;
}) {
  const { diff, verdict, onVerdict } = props;
  const [isActive, toggle] = useEvaluationToggle({
    diffId: diff.id,
    diffGroup: diff.group ?? null,
    target: verdict,
  });
  const [presses, setPresses] = useState(0);
  const accepted = verdict === EvaluationStatus.Accepted;
  const Icon = accepted ? ThumbsUpIcon : ThumbsDownIcon;
  return (
    <PhoneIconButton
      round
      wide
      filled
      tone={accepted ? "success" : "danger"}
      aria-label={accepted ? "Accept" : "Reject"}
      aria-pressed={isActive}
      disabled={props.disabled}
      onClick={() => {
        const status = toggle();
        if (status === null) {
          return;
        }
        setPresses((count) => count + 1);
        if (status === verdict) {
          onVerdict(verdict);
        }
      }}
    >
      {/* A new icon on each press, so its pop plays again. */}
      <Icon
        key={presses}
        className={presses > 0 ? "animate-press-pop" : undefined}
      />
    </PhoneIconButton>
  );
}

/** The side of a snapshot on screen, and whether it can be blended. */
function usePhoneViewMode(diff: Diff) {
  const storedViewMode = useAtomValue(buildViewModeAtom);
  return {
    viewMode: getDiffViewMode(storedViewMode, diff, { isPhone: true }),
    canBlend: checkDiffCanBeBlended(diff),
  };
}

/**
 * Always there, where the desktop sidebar swaps its tabs for it: a sheet has
 * the room, and a field in view needs no button to reveal it.
 */
function FindInput() {
  const { search, setSearch } = useSearchState();
  const { setSearchMode } = useSearchModeState();
  return (
    <label className="bg-ui focus-within:ring-primary flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 focus-within:ring-2">
      <SearchIcon className="text-low size-4 shrink-0" />
      {/* 16px: under it, iOS zooms the page in on focus. */}
      <input
        type="search"
        placeholder="Find..."
        aria-label="Find a snapshot"
        className="text-default placeholder:text-low min-w-0 flex-1 bg-transparent text-base outline-hidden"
        value={search}
        onChange={(event) => {
          const { value } = event.target;
          setSearch(value);
          startTransition(() => setSearchMode(value !== ""));
        }}
      />
    </label>
  );
}

/**
 * The snapshots list, with the search and the filters of the desktop sidebar
 * above it and the review's progress under it: the list is where a review is
 * seen as a whole, so it is where it gets submitted.
 */
function ListSheet(props: {
  progression: BuildReviewProgression | null;
  canSubmit: boolean;
  onSubmitReview: () => void;
  onPick: () => void;
}) {
  const { progression } = props;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SheetHeader title="Snapshots" />
      <div className="flex shrink-0 items-center gap-2 px-4 pb-3">
        <FindInput />
        <div className="**:data-[size=small]:border-thin shrink-0 **:data-[size=small]:size-11 **:data-[size=small]:justify-center **:data-[size=small]:rounded-xl **:data-[size=small]:bg-white [&_svg]:size-5!">
          <FilterButton />
        </div>
      </div>
      <FilterChips />
      {/* Picking a snapshot is the list's whole job: it steps aside. */}
      <BuildDiffList onPick={props.onPick} />
      {progression && progression.toReview.length > 0 ? (
        <div className="bg-app border-t-thin flex shrink-0 flex-col gap-2.5 px-4 pt-3 pb-4">
          <div className="text-low flex items-center justify-between gap-2 text-xs tabular-nums">
            <div>
              {progression.reviewed.length} / {progression.toReview.length}{" "}
              reviewed
            </div>
            <div>
              {progression.accepted.length} accepted,{" "}
              {progression.rejected.length} rejected
            </div>
          </div>
          <Progress
            scale="sm"
            value={progression.reviewed.length}
            min={0}
            max={progression.toReview.length}
          />
          {props.canSubmit ? (
            <PhoneButton variant="primary" onClick={props.onSubmitReview}>
              Submit review
            </PhoneButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** What the desktop sidebars and the overview say, as three tabs of one sheet. */
function DetailsSheet(props: {
  build: Build;
  diff: Diff;
  params: BuildParams;
  repoUrl: string | null;
  tab: DetailsTab;
  onTabChange: (tab: DetailsTab) => void;
}) {
  const { build, diff, params, repoUrl } = props;
  const { siblingDiffs } = useBuildDiffState();
  return (
    <Tabs
      value={props.tab}
      onValueChange={(value) => {
        if (value) {
          props.onTabChange(value);
        }
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <SheetHeader title="Details" />
      <PhoneSheetTabList
        aria-label="Details"
        tabs={[
          ["snapshot", "Snapshot"],
          ["build", "Build"],
          ["activity", "Activity"],
        ]}
      />
      <TabPanel value="snapshot" className={phoneSheetPanelClassName}>
        <div className="text-default text-base font-semibold break-all">
          <SnapshotName diff={diff} />
        </div>
        {/* A snapshot with no sibling has nothing to switch to: the switchers
            render an empty group, and the row goes with it. */}
        <div
          className={clsx(
            touchIconButtonsClassName,
            "has-[[role=group]:empty]:hidden *:justify-start",
          )}
        >
          <VariantSwitchers diff={diff} />
        </div>
        <ScreenshotIgnoreButton
          diff={diff}
          renderTrigger={({ isIgnored, disabled, onClick }) => (
            <PhoneButton
              size="md"
              className="self-start"
              disabled={disabled}
              onClick={onClick}
            >
              {isIgnored ? <FlagIcon /> : <FlagOffIcon />}
              {isIgnored ? "Unignore change" : "Ignore change"}
            </PhoneButton>
          )}
        />
        <SnapshotExplanationSection
          build={build}
          diff={diff}
          repoUrl={repoUrl}
        />
        <DescriptionSection diff={diff} repoUrl={repoUrl} />
        <MetadataSection
          diff={diff}
          siblingDiffs={siblingDiffs}
          repoUrl={repoUrl}
          baseBranch={build.baseBranch ?? null}
          compareBranch={build.branch}
          deploymentUrl={build.deployment?.url ?? null}
          prMerged={build.pullRequest?.merged ?? false}
        />
        {diff.test ? (
          <>
            {diff.change ? (
              <TestChangeSection
                test={diff.test}
                change={diff.change}
                occurrences={diff.last7daysOccurrences}
              />
            ) : null}
            <TestInsightsSection
              test={diff.test}
              occurrences={diff.last7daysOccurrences}
            />
            <TestActivitySection
              test={diff.test}
              change={diff.change ?? null}
            />
          </>
        ) : null}
      </TabPanel>
      <TabPanel value="build" className={phoneSheetPanelClassName}>
        <div>
          <BuildStatusChip build={build} scale="sm" />
        </div>
        <BuildInfos build={build} repoUrl={repoUrl} params={params} />
      </TabPanel>
      <TabPanel value="activity" className={phoneSheetPanelClassName}>
        <ReviewersSection build={build} />
        <ReviewActivitySection build={build} />
      </TabPanel>
    </Tabs>
  );
}
