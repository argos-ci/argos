import { startTransition, use, useRef, useState } from "react";
import { clsx } from "clsx";
import { useAtom } from "jotai";
import {
  ArrowDownIcon,
  ArrowLeftRightIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronsDownIcon,
  ChevronsUpIcon,
  EyeIcon,
  EyeOffIcon,
  FlagIcon,
  FlagOffIcon,
  FlaskConicalIcon,
  InfoIcon,
  ListIcon,
  MessageSquarePlusIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react";
import { Link } from "react-router";

import { BuildDiffDetail } from "@/containers/Build/BuildDiffDetail";
import { checkCanCommentOnDiff } from "@/containers/Build/BuildDiffDetailToolbar";
import { checkDiffHasChangesOverlay } from "@/containers/Build/BuildDiffDetailToolbar";
import { buildDiffFitContainedAtom } from "@/containers/Build/BuildDiffFit";
import { getDiffGroupDefinition } from "@/containers/Build/BuildDiffGroup";
import { useBuildDiffHighlighterContext } from "@/containers/Build/BuildDiffHighlighterContext";
import {
  buildViewModeAtom,
  checkDiffCanBeBlended,
  getEffectiveViewMode,
  getPhoneViewMode,
  type ViewMode,
} from "@/containers/Build/BuildViewMode";
import { CommentsEnabledContext } from "@/containers/Build/CommentsContext";
import { useCommentTool } from "@/containers/Build/CommentTool";
import { overlayVisibleAtom } from "@/containers/Build/OverlayStyle";
import { useZoomerSyncContext } from "@/containers/Build/Zoomer";
import { BuildStatusChip } from "@/containers/BuildStatusChip";
import { useProjectPermission } from "@/containers/Project/PermissionsContext";
import { DocumentType, graphql } from "@/gql";
import {
  BuildStatus,
  BuildType,
  ProjectPermission,
  ScreenshotDiffStatus,
} from "@/gql/graphql";
import { BottomSheet } from "@/ui/BottomSheet";
import { Progress } from "@/ui/Progress";
import { Switch } from "@/ui/Switch";
import { PillTab, TabList, TabPanel, Tabs } from "@/ui/Tab";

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
import { FilterButton } from "../metadata/filters/FilterButton";
import { FilterChips } from "../metadata/filters/FilterChips";
import { VariantSwitchers } from "../metadata/variants/VariantSwitchers";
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
import {
  PhoneButton,
  PhoneCard,
  PhoneIconButton,
  PhoneRow,
  phoneRowClassName,
  PhoneSectionTitle,
  Segmented,
  SheetHeader,
} from "./PhoneUI";

const _BuildFragment = graphql(`
  fragment PhoneBuildReview_Build on Build {
    ...BuildDiffDetail_Build
    ...BuildInfos_Build
    ...RightSidebar_Build
    ...BuildStatusChip_Build
    ...BuildReviewability_Build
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

type Sheet = "list" | "options" | "details" | "review" | null;
type DetailsTab = "snapshot" | "build" | "activity";

/**
 * The review loop on a phone: the snapshot edge to edge, a dock under it with
 * what is pressed on every snapshot, and everything else (the list, the view
 * options, the details, the review form) in sheets that come up over it.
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
  const reviewability = useBuildReviewability(build);
  const progression = reviewability.reviewable
    ? reviewability.progression
    : null;

  // Picking a snapshot in the list is the list's whole job: it steps aside.
  const activeDiffId = activeDiff?.id ?? null;
  const [prevActiveDiffId, setPrevActiveDiffId] = useState(activeDiffId);
  if (activeDiffId !== prevActiveDiffId) {
    setPrevActiveDiffId(activeDiffId);
    if (sheet === "list") {
      setSheet(null);
    }
  }

  const openDetails = (tab: DetailsTab) => {
    setDetailsTab(tab);
    setSheet("details");
  };
  const getSheetProps = (name: NonNullable<Sheet>) => ({
    open: sheet === name,
    onOpenChange: (open: boolean) => setSheet(open ? name : null),
  });

  return (
    <>
      <SnapshotBar
        diff={activeDiff}
        progression={progression}
        onOpenDetails={() => openDetails("snapshot")}
      />
      <div className="bg-ui relative flex min-h-0 min-w-0 flex-1 flex-col">
        <BuildDiffDetail build={build} diff={activeDiff} />
        {activeDiff && checkDiffHasChangesOverlay(activeDiff) ? (
          <ChangeJumpButtons />
        ) : null}
      </div>
      {activeDiff ? (
        <Dock
          diff={activeDiff}
          buildType={build.type ?? null}
          isSubsetBuild={build.subset}
          onOpenList={() => setSheet("list")}
          onOpenOptions={() => setSheet("options")}
        />
      ) : null}
      <BottomSheet
        {...getSheetProps("list")}
        aria-label="Snapshots"
        className="h-[88dvh]"
      >
        <ListSheet
          progression={progression}
          canSubmit={checkCanSubmitReview(project)}
          onSubmitReview={() => setSheet("review")}
        />
      </BottomSheet>
      <BottomSheet {...getSheetProps("options")} aria-label="View options">
        {activeDiff ? <OptionsSheet diff={activeDiff} /> : null}
      </BottomSheet>
      <BottomSheet
        {...getSheetProps("details")}
        aria-label="Details"
        className="h-[88dvh]"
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
 * Moves the screenshot to the previous or next changed area. On the picture,
 * beside the strip that locates the changes, so the move is seen as it
 * happens; in red like the areas they walk.
 */
function ChangeJumpButtons() {
  const { highlighter } = useBuildDiffHighlighterContext();
  const className = "h-10! w-10! shadow-xs";
  return (
    <div className="absolute bottom-4 left-6 flex flex-col gap-2">
      <PhoneIconButton
        round
        tone="danger"
        className={className}
        aria-label="Previous change"
        disabled={!highlighter}
        onClick={() => highlighter?.go(-1)}
      >
        <ChevronsUpIcon />
      </PhoneIconButton>
      <PhoneIconButton
        round
        tone="danger"
        className={className}
        aria-label="Next change"
        disabled={!highlighter}
        onClick={() => highlighter?.go(1)}
      >
        <ChevronsDownIcon />
      </PhoneIconButton>
    </div>
  );
}

function checkCanSubmitReview(project: Project): boolean {
  return Boolean(
    project.build &&
    [
      BuildStatus.Accepted,
      BuildStatus.Rejected,
      BuildStatus.ChangesDetected,
    ].includes(project.build.status) &&
    project.permissions.includes(ProjectPermission.Review),
  );
}

/** Touch height for the icon buttons borrowed from the desktop toolbars. */
const touchIconButtonsClassName =
  "**:data-[size=medium]:size-11 [&_button]:justify-center [&_svg]:size-5!";

const barButtonClassName =
  "focus-ring text-default active:bg-hover flex size-11 shrink-0 items-center justify-center rounded-xl [&_svg]:size-5";

/**
 * Says which snapshot is on screen and where it stands in the review, between
 * the way back to the overview and the two doors to what is known about it.
 */
function SnapshotBar(props: {
  diff: Diff | null;
  progression: BuildReviewProgression | null;
  onOpenDetails: () => void;
}) {
  const { diff, progression } = props;
  const goToBuildOverview = useGoToBuildOverview();
  return (
    <div className="bg-app border-b-thin flex min-h-14 shrink-0 items-center gap-1.5 px-1.5 py-1">
      <button
        type="button"
        className={barButtonClassName}
        aria-label="Build overview"
        onClick={goToBuildOverview}
      >
        <ChevronLeftIcon />
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        {diff ? (
          <>
            {/* Up to two lines, broken anywhere: a snapshot name is a path,
                and its end is the part that tells two of them apart. */}
            <h1 className="text-default line-clamp-2 text-sm leading-[1.125rem] font-semibold break-all">
              {diff.name}
            </h1>
            <div className="text-low text-xs leading-4">
              <SnapshotStanding diff={diff} progression={progression} />
            </div>
          </>
        ) : null}
      </div>
      {diff ? (
        <>
          <CommentToolButton diff={diff} />
          <button
            type="button"
            className={barButtonClassName}
            aria-label="Details"
            onClick={props.onOpenDetails}
          >
            <InfoIcon />
          </button>
        </>
      ) : null}
    </div>
  );
}

/**
 * Arms the comment tool: the next tap on the screenshot pins a comment there.
 * Reading the comments is the Details sheet's Activity tab.
 */
function CommentToolButton(props: { diff: Diff }) {
  const { mode, activateHand, activateComment } = useCommentTool();
  const commentsEnabled = use(CommentsEnabledContext);
  const canReview = useProjectPermission(ProjectPermission.Review);
  if (!commentsEnabled || !canReview || !checkCanCommentOnDiff(props.diff)) {
    return null;
  }
  const armed = mode === "comment";
  return (
    <button
      type="button"
      className={clsx(
        barButtonClassName,
        "aria-pressed:bg-primary-app aria-pressed:text-primary-low",
      )}
      aria-label="Comment on the screenshot"
      aria-pressed={armed}
      onClick={armed ? activateHand : activateComment}
    >
      <MessageSquarePlusIcon />
    </button>
  );
}

function getViewportLabel(diff: Diff): string | null {
  const width = diff.compareScreenshot?.metadata?.viewport?.width;
  return width ? `${width}px` : null;
}

function SnapshotStanding(props: {
  diff: Diff;
  progression: BuildReviewProgression | null;
}) {
  const { diff, progression } = props;
  const status =
    diff.status === ScreenshotDiffStatus.Pending
      ? null
      : getDiffGroupDefinition(diff.status).label;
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
 * the picture. Top row: which side is on screen and how it is read. Bottom
 * row: move through the list, then rule.
 */
function Dock(props: {
  diff: Diff;
  buildType: BuildType | null;
  isSubsetBuild: boolean;
  onOpenList: () => void;
  onOpenOptions: () => void;
}) {
  const { diff, buildType, isSubsetBuild } = props;
  const canBeReviewed =
    buildType !== BuildType.Reference &&
    checkDiffCanBeReviewed(diff.status, { isSubsetBuild });
  const [overlayVisible, setOverlayVisible] = useAtom(overlayVisibleAtom);
  const goToNextDiff = useGoToNextDiff();
  const hasNextDiff = useHasNextDiff();
  const goToPreviousDiff = useGoToPreviousDiff();
  const hasPreviousDiff = useHasPreviousDiff();
  const goToBuildOverview = useGoToBuildOverview();
  return (
    <div className="bg-app border-t-thin flex shrink-0 flex-col gap-2.5 px-3 pt-2.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
      <div className="flex items-center gap-2">
        <SideToggle diff={diff} />
        {checkDiffHasChangesOverlay(diff) ? (
          <PhoneIconButton
            // Red like the overlay it shows, and like the desktop's toggle.
            tone="danger"
            aria-label="Changes overlay"
            aria-pressed={overlayVisible}
            onClick={() => setOverlayVisible((visible) => !visible)}
          >
            {overlayVisible ? <EyeIcon /> : <EyeOffIcon />}
          </PhoneIconButton>
        ) : null}
        <PhoneIconButton
          aria-label="View options"
          onClick={props.onOpenOptions}
        >
          <SlidersHorizontalIcon />
        </PhoneIconButton>
      </div>
      <div className="flex items-center gap-1.5">
        <PhoneIconButton
          round
          aria-label="Snapshots list"
          onClick={props.onOpenList}
        >
          <ListIcon />
        </PhoneIconButton>
        <PhoneIconButton
          round
          aria-label={hasPreviousDiff ? "Previous snapshot" : "Build overview"}
          onClick={() =>
            hasPreviousDiff ? goToPreviousDiff() : goToBuildOverview()
          }
        >
          <ArrowUpIcon />
        </PhoneIconButton>
        <PhoneIconButton
          round
          aria-label="Next snapshot"
          disabled={!hasNextDiff}
          onClick={goToNextDiff}
        >
          <ArrowDownIcon />
        </PhoneIconButton>
        <div className="flex flex-1 justify-center">
          <HoldToCompareButton diff={diff} />
        </div>
        <VerdictButtons diff={diff} disabled={!canBeReviewed} />
      </div>
    </div>
  );
}

function VerdictButtons(props: { diff: Diff; disabled: boolean }) {
  const canReview = useProjectPermission(ProjectPermission.Review);
  const target = {
    diffId: props.diff.id,
    diffGroup: props.diff.group ?? null,
  };
  const [isRejected, toggleReject] = useEvaluationToggle({
    ...target,
    target: EvaluationStatus.Rejected,
  });
  const [isAccepted, toggleAccept] = useEvaluationToggle({
    ...target,
    target: EvaluationStatus.Accepted,
  });
  if (!canReview) {
    return null;
  }
  return (
    <>
      <PhoneIconButton
        round
        wide
        className="min-w-12 shrink!"
        tone="danger"
        aria-label="Reject"
        aria-pressed={isRejected}
        disabled={props.disabled}
        onClick={toggleReject}
      >
        <ThumbsDownIcon />
      </PhoneIconButton>
      <PhoneIconButton
        round
        wide
        className="min-w-12 shrink!"
        tone="success"
        aria-label="Accept"
        aria-pressed={isAccepted}
        disabled={props.disabled}
        onClick={toggleAccept}
      >
        <ThumbsUpIcon />
      </PhoneIconButton>
    </>
  );
}

/**
 * Shows the other side for as long as it is held, and gives the pane back on
 * release: the quickest way to see what moved, with the thumb staying put.
 */
function HoldToCompareButton(props: { diff: Diff }) {
  const [storedViewMode, setViewMode] = useAtom(buildViewModeAtom);
  const canBlend = checkDiffCanBeBlended(props.diff);
  const viewMode = getPhoneViewMode(
    getEffectiveViewMode(storedViewMode, canBlend),
  );
  // The mode to give back, set only while the button is held.
  const heldFromRef = useRef<ViewMode | null>(null);
  const release = () => {
    const from = heldFromRef.current;
    if (from) {
      heldFromRef.current = null;
      setViewMode(from);
    }
  };
  return (
    <PhoneIconButton
      round
      aria-label="Hold to compare"
      disabled={!canBlend}
      // A long press must not select text or open the system menu.
      className="touch-none select-none [-webkit-touch-callout:none]"
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        if (heldFromRef.current) {
          return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        heldFromRef.current = storedViewMode;
        setViewMode(viewMode === "baseline" ? "changes" : "baseline");
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <ArrowLeftRightIcon />
    </PhoneIconButton>
  );
}

/**
 * Flips the pane between the two sides of the comparison. It doubles as the
 * pane's label: the raised half is what is on screen. In a blended mode both
 * sides are, so neither half is raised and pressing one leaves the blend.
 */
function SideToggle(props: { diff: Diff }) {
  const [storedViewMode, setViewMode] = useAtom(buildViewModeAtom);
  const viewMode = getPhoneViewMode(
    getEffectiveViewMode(storedViewMode, checkDiffCanBeBlended(props.diff)),
  );
  return (
    <Segmented
      aria-label="Side"
      className="flex-1"
      value={
        viewMode === "baseline" || viewMode === "changes" ? viewMode : null
      }
      options={[
        { value: "baseline", label: "Baseline" },
        { value: "changes", label: "Changes" },
      ]}
      onChange={(next: ViewMode) => {
        startTransition(() => setViewMode(next));
      }}
    />
  );
}

/**
 * How the comparison is read. Everything the desktop spreads over its two
 * toolbars and that is not pressed on every snapshot, with its name next to
 * it: there is no tooltip to ask on a touch screen.
 */
function OptionsSheet(props: { diff: Diff }) {
  const { diff } = props;
  const params = useProjectParams();
  const canBlend = checkDiffCanBeBlended(diff);
  const hasOverlay = checkDiffHasChangesOverlay(diff);
  const [storedViewMode, setViewMode] = useAtom(buildViewModeAtom);
  const viewMode = getPhoneViewMode(
    getEffectiveViewMode(storedViewMode, canBlend),
  );
  const [overlayVisible, setOverlayVisible] = useAtom(overlayVisibleAtom);
  const [contained, setContained] = useAtom(buildDiffFitContainedAtom);
  const { reset } = useZoomerSyncContext();
  const testId = diff.test?.id;
  return (
    <>
      <SheetHeader title="View options" />
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-4">
        {canBlend ? (
          <>
            <PhoneSectionTitle>Compare</PhoneSectionTitle>
            <Segmented
              aria-label="Compare mode"
              className="shrink-0"
              value={
                viewMode === "onion" || viewMode === "swipe"
                  ? viewMode
                  : "toggle"
              }
              options={[
                { value: "toggle", label: "Toggle" },
                { value: "swipe", label: "Swipe" },
                { value: "onion", label: "Onion skin" },
              ]}
              onChange={(next) => {
                startTransition(() =>
                  setViewMode(next === "toggle" ? "changes" : next),
                );
              }}
            />
          </>
        ) : null}
        <PhoneCard>
          {hasOverlay ? (
            <PhoneRow label="Changes overlay">
              <Switch
                size="lg"
                aria-label="Changes overlay"
                checked={overlayVisible}
                onCheckedChange={setOverlayVisible}
              />
            </PhoneRow>
          ) : null}
          <PhoneRow label="Fit the screenshot">
            <Switch
              size="lg"
              aria-label="Fit the screenshot"
              checked={contained}
              onCheckedChange={(next) => {
                startTransition(() => setContained(next));
                reset();
              }}
            />
          </PhoneRow>
        </PhoneCard>

        {/* A snapshot with no sibling has nothing to switch to: the switchers
            render an empty group, and the section goes with it. */}
        <div className="flex flex-col gap-3 has-[[role=group]:empty]:hidden">
          <PhoneSectionTitle>Variant</PhoneSectionTitle>
          <PhoneCard>
            <div
              className={clsx(
                phoneRowClassName,
                touchIconButtonsClassName,
                "*:justify-start",
              )}
            >
              <VariantSwitchers diff={diff} />
            </div>
          </PhoneCard>
        </div>

        <PhoneSectionTitle>This snapshot</PhoneSectionTitle>
        <PhoneCard>
          <ScreenshotIgnoreButton
            diff={diff}
            renderTrigger={({ isIgnored, disabled, onClick }) => (
              <button
                type="button"
                disabled={disabled}
                onClick={onClick}
                className={clsx(
                  phoneRowClassName,
                  "active:bg-hover disabled:opacity-disabled w-full text-left font-medium",
                )}
              >
                {isIgnored ? (
                  <FlagIcon className="text-low size-5 shrink-0" />
                ) : (
                  <FlagOffIcon className="text-low size-5 shrink-0" />
                )}
                {isIgnored ? "Unignore change" : "Ignore change"}
              </button>
            )}
          />
          {testId && params ? (
            <Link
              to={getTestURL(
                { ...params, testId },
                { change: diff.change?.id },
              )}
              className={clsx(phoneRowClassName, "active:bg-hover font-medium")}
            >
              <FlaskConicalIcon className="text-low size-5 shrink-0" />
              View test details
            </Link>
          ) : null}
        </PhoneCard>
      </div>
    </>
  );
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
      <BuildDiffList />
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

const detailsPanelClassName =
  // The sheet is the app's off-white, so the sidebar's panels turn white on it
  // to stand out the way the cards of the other sheets do.
  "dark:**:data-panel:bg-subtle flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain px-4 py-3 **:data-panel:bg-white **:data-panel:shadow-none";

/** The two desktop sidebars' panels, as the three tabs of one sheet. */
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
          props.onTabChange(value as DetailsTab);
        }
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <SheetHeader title="Details" />
      {/* The desktop pills are sized for a mouse: here each tab takes a third
          of the row, at touch height. */}
      <TabList aria-label="Details" className="flex shrink-0 gap-2 px-4 pb-1">
        {(
          [
            ["snapshot", "Snapshot"],
            ["build", "Build"],
            ["activity", "Activity"],
          ] as const
        ).map(([value, label]) => (
          <PillTab
            key={value}
            value={value}
            className="flex-1 justify-center py-2.5! text-sm!"
          >
            {label}
          </PillTab>
        ))}
      </TabList>
      <TabPanel value="snapshot" className={detailsPanelClassName}>
        <div className="text-default text-base font-semibold break-all">
          {diff.name}
        </div>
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
            <TestInsightsSection test={diff.test} diff={diff} />
            <TestActivitySection
              test={diff.test}
              change={diff.change ?? null}
            />
          </>
        ) : null}
      </TabPanel>
      <TabPanel value="build" className={detailsPanelClassName}>
        <div>
          <BuildStatusChip build={build} scale="sm" />
        </div>
        <BuildInfos build={build} repoUrl={repoUrl} params={params} />
      </TabPanel>
      <TabPanel value="activity" className={detailsPanelClassName}>
        <ReviewersSection build={build} />
        <ReviewActivitySection build={build} />
      </TabPanel>
    </Tabs>
  );
}
