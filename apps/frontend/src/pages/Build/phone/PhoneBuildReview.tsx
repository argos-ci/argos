import {
  startTransition,
  use,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { clsx } from "clsx";
import { useAtom } from "jotai";
import {
  ArrowLeftRightIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  EyeIcon,
  EyeOffIcon,
  FlagIcon,
  FlagOffIcon,
  InfoIcon,
  LocateFixedIcon,
  MaximizeIcon,
  MessageSquarePlusIcon,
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
import { useBuildDiffHighlighterContext } from "@/containers/Build/BuildDiffHighlighterContext";
import {
  buildViewModeAtom,
  checkDiffCanBeBlended,
  getDiffSoleSide,
  getDiffViewMode,
  type ViewMode,
} from "@/containers/Build/BuildViewMode";
import { CommentsEnabledContext } from "@/containers/Build/CommentsContext";
import { useCommentTool } from "@/containers/Build/CommentTool";
import { overlayVisibleAtom } from "@/containers/Build/OverlayStyle";
import {
  useZoomerSyncContext,
  useZoomTransform,
} from "@/containers/Build/Zoomer";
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
  Menu,
  MenuItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu-kit";
import { Progress } from "@/ui/Progress";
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
import {
  PhoneButton,
  PhoneChip,
  PhoneIconButton,
  SheetHeader,
  whitePanelsClassName,
} from "./PhoneUI";
import { SnapshotStatusChip } from "./SnapshotStatusChip";
import { useVerdictStamp, type Verdict } from "./VerdictStamp";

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

/** How long the edge buttons stay drawn when the screen opens, in ms. */
const EDGE_HINT_DURATION = 1800;

/**
 * The picture, with the two controls that set how it is looked at floating
 * over its bottom corners, and a button down each side that moves to the
 * previous or next snapshot.
 */
function SnapshotStage(props: {
  build: Build;
  diff: Diff;
  /** Drawn over all of it: the verdict stamp. */
  children: ReactNode;
}) {
  const { build, diff } = props;
  const { mode } = useCommentTool();
  const goToNextDiff = useGoToNextDiff();
  const hasNextDiff = useHasNextDiff();
  const goToPreviousDiff = useGoToPreviousDiff();
  const hasPreviousDiff = useHasPreviousDiff();
  // Nothing says the sides can be tapped, so they show themselves when the
  // screen opens, then get out of the picture's way.
  const [hinting, setHinting] = useState(true);
  useEffect(() => {
    const timeout = setTimeout(() => setHinting(false), EDGE_HINT_DURATION);
    return () => clearTimeout(timeout);
  }, []);
  // Placing a comment takes the whole picture, its sides included.
  const showEdges = mode !== "comment";
  return (
    <div className="bg-ui relative flex min-h-0 min-w-0 flex-1 flex-col">
      <BuildDiffDetail build={build} diff={diff} />
      {showEdges && hasPreviousDiff ? (
        <EdgeButton
          side="left"
          aria-label="Previous snapshot"
          hinting={hinting}
          onClick={() => goToPreviousDiff()}
        />
      ) : null}
      {showEdges && hasNextDiff ? (
        <EdgeButton
          side="right"
          aria-label="Next snapshot"
          hinting={hinting}
          onClick={() => goToNextDiff()}
        />
      ) : null}
      {/* 8px inside the picture's frame, which the pane insets by 16px on the
          left, for the strip locating the changes, and 8px elsewhere: the
          chips sit on the picture and leave the strip in full view. */}
      <div className="pointer-events-none absolute right-4 bottom-4 left-6 z-10 flex items-end justify-between *:pointer-events-auto">
        {getDiffSoleSide(diff.status) ? (
          <SnapshotStatusChip
            status={diff.status}
            isSubsetBuild={build.subset}
          />
        ) : (
          <SideMenu diff={diff} />
        )}
        <FitButton />
      </div>
      {props.children}
    </div>
  );
}

/**
 * A strip down one side of the picture that moves to another snapshot.
 * Invisible at rest so it hides nothing: it is drawn while `hinting`, and for
 * as long as it is pressed.
 */
function EdgeButton(props: {
  side: "left" | "right";
  "aria-label": string;
  hinting: boolean;
  onClick: () => void;
}) {
  const { side, hinting } = props;
  const Icon = side === "left" ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      aria-label={props["aria-label"]}
      onClick={props.onClick}
      // Tappable from the screen's edge, wider on the left where the pane
      // keeps a gutter for the strip locating the changes.
      className={clsx(
        "group/edge absolute inset-y-0 z-[5] flex py-2 select-none [-webkit-touch-callout:none]",
        side === "left" ? "left-0 w-14 pl-4" : "right-0 w-12 pr-2",
      )}
    >
      {/* A flat panel in the app's own colour, so it reads as a control on
          any screenshot, dark or light. It is drawn on the picture's frame,
          with its corners, and its shadow falls on the picture: a filet
          alone is lost on a white screenshot. */}
      <span
        aria-hidden
        // Shown on a timer, then faded: a capture taken at the wrong moment
        // would catch it half there. Argos never draws it.
        data-visual-test="transparent"
        className={clsx(
          "bg-app/85 text-default flex flex-1 items-center justify-center transition-opacity duration-500 motion-reduce:transition-none group-active/edge:opacity-100 group-active/edge:duration-0 [&_svg]:size-6",
          side === "left"
            ? "border-r-thin rounded-l-md shadow-[6px_0_12px_-4px_rgb(0_0_0/0.18)]"
            : "border-l-thin rounded-r-md shadow-[-6px_0_12px_-4px_rgb(0_0_0/0.18)]",
          hinting ? "opacity-100" : "opacity-0",
        )}
      >
        <Icon />
      </span>
    </button>
  );
}

/** Gives the whole screenshot back, so it shows only once the view moved. */
function FitButton() {
  const { reset } = useZoomerSyncContext();
  const { scale, x, y } = useZoomTransform();
  if (scale === 1 && x === 0 && y === 0) {
    return null;
  }
  return (
    <PhoneChip aria-label="Fit view" onClick={reset}>
      <MaximizeIcon />
    </PhoneChip>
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
    <div className="bg-app border-b-thin flex min-h-14 shrink-0 items-center gap-1.5 px-1.5 py-1">
      <PhoneIconButton
        ghost
        aria-label="Build overview"
        onClick={goToBuildOverview}
      >
        <ChevronLeftIcon />
      </PhoneIconButton>
      {diff ? (
        <button
          type="button"
          aria-label={`${diff.name}, open the snapshots list`}
          className="focus-ring active:bg-hover -mx-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1 py-0.5 text-left"
          onClick={props.onOpenList}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-px">
            {/* Up to two lines, broken anywhere: a snapshot name is a path,
                and its end is the part that tells two of them apart. */}
            <span
              role="heading"
              aria-level={1}
              className="text-default line-clamp-2 text-sm leading-[1.125rem] font-semibold break-all"
            >
              {diff.name}
            </span>
            <span className="text-low text-xs leading-4">
              <SnapshotStanding
                diff={diff}
                isSubsetBuild={props.isSubsetBuild}
                progression={progression}
              />
            </span>
          </span>
          <ChevronDownIcon className="text-low size-4 shrink-0" />
        </button>
      ) : (
        <div className="flex-1" />
      )}
      {diff ? (
        <PhoneIconButton
          ghost
          aria-label="Details"
          onClick={props.onOpenDetails}
        >
          <InfoIcon />
        </PhoneIconButton>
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
    <PhoneIconButton
      aria-label="Comment on the screenshot"
      aria-pressed={armed}
      onClick={armed ? activateHand : activateComment}
    >
      <MessageSquarePlusIcon />
    </PhoneIconButton>
  );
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
      aria-label={`${diff.name}, view test details`}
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
  const [overlayVisible, setOverlayVisible] = useAtom(overlayVisibleAtom);
  const hasChanges = checkDiffHasChangesOverlay(diff);
  return (
    <div className="bg-app border-t-thin flex shrink-0 items-center gap-1.5 px-3 pt-2.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
      <CommentToolButton diff={diff} />
      {hasChanges ? <NextChangeButton /> : null}
      {hasChanges ? (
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
      {/* With a single picture, the other side has none to show. */}
      {getDiffSoleSide(diff.status) ? null : <SwitchSideButton diff={diff} />}
      {hasChanges ? null : <div className="flex-1" />}
      <VerdictButtons
        diff={diff}
        disabled={!canBeReviewed}
        onVerdict={props.onVerdict}
      />
    </div>
  );
}

/** Above this many changes, their count no longer fits beside its noun. */
const MAX_SPELLED_CHANGES = 99;

/**
 * Zooms to the next changed area, and round to the first one after the last.
 * Says how many there are, in words since a bare number beside a target says
 * nothing of what it counts, then which one is on screen. With none it says
 * so: it keeps its width so the buttons beside it never move from one
 * snapshot to the next, and an empty box that wide reads as broken.
 */
function NextChangeButton() {
  const { highlighter, progress, loading } = useBuildDiffHighlighterContext();
  // The noun takes the icon's room: the button is some 100px wide.
  const { label, icon } = (() => {
    if (!progress) {
      return { label: null, icon: true };
    }
    const { index, count } = progress;
    if (count === 0) {
      return { label: "No changes", icon: false };
    }
    if (index !== null) {
      return { label: `${index + 1} / ${count}`, icon: true };
    }
    if (count > MAX_SPELLED_CHANGES) {
      return { label: String(count), icon: true };
    }
    return {
      label: `${count} ${count === 1 ? "change" : "changes"}`,
      icon: false,
    };
  })();
  return (
    <PhoneButton
      size="md"
      className="min-w-fit flex-1 px-1.5! text-[13px]! whitespace-nowrap tabular-nums [&_svg]:size-5"
      aria-label={label && icon ? `Next change, ${label}` : "Next change"}
      aria-busy={loading}
      disabled={!highlighter}
      onClick={() => highlighter?.go(1)}
    >
      {icon ? <LocateFixedIcon /> : null}
      {label}
    </PhoneButton>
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

const sideLabels: Record<ViewMode, string> = {
  baseline: "Baseline",
  changes: "Changes",
  // A phone has one pane: side by side is read as the changes.
  split: "Changes",
  swipe: "Swipe",
  onion: "Onion skin",
};

/** The side on screen, and the way to set it. */
function usePhoneViewMode(diff: Diff) {
  const [storedViewMode, setViewMode] = useAtom(buildViewModeAtom);
  const canBlend = checkDiffCanBeBlended(diff);
  const viewMode = getDiffViewMode(storedViewMode, diff, { isPhone: true });
  const select = (next: ViewMode) => {
    startTransition(() => setViewMode(next));
  };
  return { viewMode, canBlend, select };
}

/**
 * Shows the other side for as long as it is held, then goes back: a glance at
 * the baseline while reading the changes, or the reverse. Choosing the side
 * that stays is the menu on the picture.
 */
function SwitchSideButton(props: { diff: Diff }) {
  const { viewMode, select } = usePhoneViewMode(props.diff);
  // The mode to go back to, while the button is held.
  const heldFrom = useRef<ViewMode | null>(null);
  const [held, setHeld] = useState(false);
  const press = () => {
    if (heldFrom.current !== null) {
      return;
    }
    heldFrom.current = viewMode;
    setHeld(true);
    select(viewMode === "baseline" ? "changes" : "baseline");
  };
  const release = () => {
    if (heldFrom.current === null) {
      return;
    }
    select(heldFrom.current);
    heldFrom.current = null;
    setHeld(false);
  };
  const isHoldKey = (event: React.KeyboardEvent) =>
    event.key === " " || event.key === "Enter";
  return (
    <PhoneIconButton
      aria-label="Hold to see the other side"
      aria-pressed={held}
      // A long press is the gesture: it must not scroll or open the system
      // menu instead.
      className="touch-none"
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        // Captured, so a finger that slides off the button still releases it.
        event.currentTarget.setPointerCapture(event.pointerId);
        press();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onKeyDown={(event) => {
        if (isHoldKey(event)) {
          event.preventDefault();
          press();
        }
      }}
      onKeyUp={(event) => {
        if (isHoldKey(event)) {
          release();
        }
      }}
      onBlur={release}
    >
      <ArrowLeftRightIcon />
    </PhoneIconButton>
  );
}

/**
 * Names the side on screen, on the picture it describes, and opens the
 * choice: the two sides, then the blended modes.
 */
function SideMenu(props: { diff: Diff }) {
  const { viewMode, canBlend, select } = usePhoneViewMode(props.diff);
  return (
    <MenuRoot>
      <MenuTrigger>
        <PhoneChip
          aria-label={`Side: ${sideLabels[viewMode]}`}
          className="pr-2 pl-3"
        >
          {sideLabels[viewMode]}
          <ChevronUpIcon className="text-low" />
        </PhoneChip>
      </MenuTrigger>
      <Menu side="top" align="start" fitContent aria-label="Compare">
        {(["baseline", "changes"] as const).map((mode) => (
          <MenuItem
            key={mode}
            checked={viewMode === mode}
            onAction={() => select(mode)}
          >
            {sideLabels[mode]}
          </MenuItem>
        ))}
        {canBlend ? (
          <>
            <MenuSeparator />
            {(["swipe", "onion"] as const).map((mode) => (
              <MenuItem
                key={mode}
                checked={viewMode === mode}
                onAction={() => select(mode)}
              >
                {sideLabels[mode]}
              </MenuItem>
            ))}
          </>
        ) : null}
      </Menu>
    </MenuRoot>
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

const detailsPanelClassName = clsx(
  whitePanelsClassName,
  "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain px-4 py-3",
);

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
