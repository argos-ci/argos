import { startTransition, useRef, useState, type ReactNode } from "react";
import { clsx } from "clsx";
import { useAtom, useSetAtom } from "jotai";
import {
  ArrowLeftRightIcon,
  ChevronUpIcon,
  EyeIcon,
  EyeOffIcon,
  LocateFixedIcon,
  MaximizeIcon,
  MessageSquarePlusIcon,
} from "lucide-react";

import {
  Menu,
  MenuItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
} from "@/ui/menu-kit";
import {
  PhoneButton,
  PhoneChip,
  PhoneEdgeButtons,
  PhoneIconButton,
  type PhoneEdgeTarget,
} from "@/ui/PhoneUI";

import { useBuildDiffHighlighterContext } from "./BuildDiffHighlighterContext";
import {
  buildViewModeAtom,
  type SideLabels,
  type ViewMode,
} from "./BuildViewMode";
import { useCommentTool } from "./CommentTool";
import { overlayVisibleAtom } from "./OverlayStyle";
import { useZoomerSyncContext, useZoomTransform } from "./Zoomer";

/**
 * The controls a phone puts on and under a picture being compared, shared by
 * a build's snapshot and a shared media pair: the same viewer underneath, the
 * same atoms, so a side picked on one is picked on the other.
 */

/**
 * The picture, with a button down each side to the previous and next item,
 * and over its bottom corners the side on screen and the way back to the whole
 * picture.
 */
export function PhoneViewerStage(props: {
  /** The viewer, filling the stage. */
  children: ReactNode;
  previous: PhoneEdgeTarget | null;
  next: PhoneEdgeTarget | null;
  /** The viewer keeps a gutter on its left: a build's strip locating the changes. */
  leftGutter?: boolean;
  /** Over the bottom left corner: the side on screen. */
  side: ReactNode;
  /** Drawn over all of it. */
  overlay?: ReactNode;
}) {
  const { mode } = useCommentTool();
  // Placing a comment takes the whole picture, its sides included.
  const showEdges = mode !== "comment";
  return (
    <div className="bg-ui relative flex min-h-0 min-w-0 flex-1 flex-col">
      {props.children}
      <PhoneEdgeButtons
        leftGutter={props.leftGutter}
        previous={showEdges ? props.previous : null}
        next={showEdges ? props.next : null}
      />
      {/* 8px inside the picture's frame, which the viewer insets by 8px, and
          by 16px beside a gutter: the chips sit on the picture and leave the
          gutter in full view. */}
      <div
        className={clsx(
          "pointer-events-none absolute right-4 bottom-4 z-10 flex items-end justify-between *:pointer-events-auto",
          props.leftGutter ? "left-6" : "left-4",
        )}
      >
        <div>{props.side}</div>
        <PhoneFitButton />
      </div>
      {props.overlay}
    </div>
  );
}

/** Sets the side or blend a comparison is shown in. */
function useSelectViewMode() {
  const setViewMode = useSetAtom(buildViewModeAtom);
  return (next: ViewMode) => {
    startTransition(() => setViewMode(next));
  };
}

function getViewModeLabel(viewMode: ViewMode, labels: SideLabels): string {
  switch (viewMode) {
    case "baseline":
      return labels.baseline;
    // A phone has one pane: side by side is read as the changes.
    case "split":
    case "changes":
      return labels.changes;
    case "swipe":
      return "Swipe";
    case "onion":
      return "Onion skin";
  }
}

/**
 * Names the side on screen, on the picture it describes, and opens the
 * choice: the two sides, then the blended modes.
 */
export function PhoneSideMenu(props: {
  viewMode: ViewMode;
  canBlend: boolean;
  labels: SideLabels;
}) {
  const { viewMode, canBlend, labels } = props;
  const select = useSelectViewMode();
  const label = getViewModeLabel(viewMode, labels);
  return (
    <MenuRoot>
      <MenuTrigger>
        <PhoneChip aria-label={`Side: ${label}`} className="pr-2 pl-3">
          {label}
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
            {getViewModeLabel(mode, labels)}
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
                {getViewModeLabel(mode, labels)}
              </MenuItem>
            ))}
          </>
        ) : null}
      </Menu>
    </MenuRoot>
  );
}

/**
 * Shows the other side for as long as it is held, then goes back: a glance at
 * the baseline while reading the changes, or the reverse. Choosing the side
 * that stays is {@link PhoneSideMenu}.
 */
export function PhoneHoldSideButton(props: { viewMode: ViewMode }) {
  const { viewMode } = props;
  const select = useSelectViewMode();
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

/** Gives the whole picture back, so it shows only once the view moved. */
function PhoneFitButton() {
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

/** Shows or hides the changed pixels painted over the picture. */
export function PhoneOverlayToggle() {
  const [overlayVisible, setOverlayVisible] = useAtom(overlayVisibleAtom);
  return (
    <PhoneIconButton
      // Red like the overlay it shows, and like the desktop's toggle.
      tone="danger"
      aria-label="Changes overlay"
      aria-pressed={overlayVisible}
      onClick={() => setOverlayVisible((visible) => !visible)}
    >
      {overlayVisible ? <EyeIcon /> : <EyeOffIcon />}
    </PhoneIconButton>
  );
}

/**
 * Arms the comment tool: the next tap on the picture pins a comment there.
 * Rendered only where the viewer may comment on what is on screen.
 */
export function PhoneCommentToolButton() {
  const { mode, activateHand, activateComment } = useCommentTool();
  const armed = mode === "comment";
  return (
    <PhoneIconButton
      aria-label="Comment on the image"
      aria-pressed={armed}
      onClick={armed ? activateHand : activateComment}
    >
      <MessageSquarePlusIcon />
    </PhoneIconButton>
  );
}

/** Above this many changes, their count no longer fits beside its noun. */
const MAX_SPELLED_CHANGES = 99;

/**
 * Zooms to the next changed area, and round to the first one after the last.
 * Says how many there are, in words since a bare number beside a target says
 * nothing of what it counts, then which one is on screen. With none it says
 * so: it keeps its width so the buttons beside it never move from one
 * picture to the next, and an empty box that wide reads as broken.
 */
export function PhoneNextChangeButton() {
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
