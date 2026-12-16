import { startTransition, type ReactElement } from "react";
import { useAtom } from "jotai/react";

import type { ButtonIconElementProps } from "@/ui/Button";
import {
  BaselineViewIcon,
  ChangesViewIcon,
  OnionViewIcon,
  SplitViewIcon,
  SwipeViewIcon,
} from "@/ui/Icons";
import { useEventCallback } from "@/ui/useEventCallback";

import { useBuildHotkey } from "../BuildHotkeys";
import {
  BUILD_SIDE_LABELS,
  buildViewModeAtom,
  getEffectiveViewMode,
  getSoleSideViewMode,
  getViewModeLabel,
  type DiffSide,
  type SideLabels,
  type ViewMode,
} from "../BuildViewMode";
import type { Hotkey } from "../hotkeys";
import { useZoomerSyncContext } from "../Zoomer";

export interface ViewModesProps {
  blendEnabled: boolean;
  /** The only side with a picture, when the other has none to show. */
  soleSide?: DiffSide | null;
  labels?: SideLabels;
}

interface ViewModeOption {
  viewMode: ViewMode;
  label: string;
  icon: ReactElement<ButtonIconElementProps>;
  hotkey: Hotkey;
  disabled?: boolean;
}

/**
 * Every way of looking at the comparison: one side alone, both sides apart, or
 * both sides merged. In order, the two sides come together, which is why side
 * by side sits in the middle.
 *
 * Registers the keys that pick them, so the caller has to stay mounted for them
 * to work: not inside a popup.
 */
export function useViewModes(props: ViewModesProps) {
  const { blendEnabled, soleSide = null, labels = BUILD_SIDE_LABELS } = props;
  const [storedViewMode, setViewMode] = useAtom(buildViewModeAtom);
  const viewMode = getSoleSideViewMode(
    getEffectiveViewMode(storedViewMode, blendEnabled),
    soleSide,
  );
  const baselineEnabled = soleSide !== "changes";
  const changesEnabled = soleSide !== "baseline";
  const { reset } = useZoomerSyncContext();

  const select = useEventCallback((next: ViewMode) => {
    // Entering or leaving side by side changes how many panes the zoom is
    // spread over, so the shared transform no longer means anything. Every
    // other switch keeps one pane and keeps the reviewer where they were —
    // resetting there would throw away the spot they are looking at.
    if ((viewMode === "split") !== (next === "split")) {
      reset();
    }
    startTransition(() => {
      setViewMode(next);
    });
  });

  const showBaselineHotkey = useBuildHotkey(
    "showBaseline",
    () => select("baseline"),
    { enabled: baselineEnabled },
  );
  const showChangesHotkey = useBuildHotkey(
    "showChanges",
    () => select("changes"),
    { enabled: changesEnabled },
  );
  // The key stays a toggle even though the control is a plain selection: it is
  // the way back out of side by side, and there is no second key for that.
  const toggleSplitViewHotkey = useBuildHotkey("toggleSplitView", () =>
    select(viewMode === "split" ? "changes" : "split"),
  );
  const showOnionHotkey = useBuildHotkey("showOnion", () => select("onion"), {
    enabled: blendEnabled,
  });
  const showSwipeHotkey = useBuildHotkey("showSwipe", () => select("swipe"), {
    enabled: blendEnabled,
  });

  const options: ViewModeOption[] = [
    {
      viewMode: "baseline",
      label: getViewModeLabel("baseline", labels),
      icon: <BaselineViewIcon />,
      hotkey: showBaselineHotkey,
      disabled: !baselineEnabled,
    },
    {
      viewMode: "changes",
      label: getViewModeLabel("changes", labels),
      icon: <ChangesViewIcon />,
      hotkey: showChangesHotkey,
      disabled: !changesEnabled,
    },
    {
      viewMode: "split",
      label: getViewModeLabel("split", labels),
      icon: <SplitViewIcon />,
      hotkey: toggleSplitViewHotkey,
    },
  ];
  if (blendEnabled) {
    options.push(
      {
        viewMode: "onion",
        label: getViewModeLabel("onion", labels),
        icon: <OnionViewIcon />,
        hotkey: showOnionHotkey,
      },
      {
        viewMode: "swipe",
        label: getViewModeLabel("swipe", labels),
        icon: <SwipeViewIcon />,
        hotkey: showSwipeHotkey,
      },
    );
  }

  return { viewMode, select, options };
}
