import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invariant } from "@argos/util/invariant";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import {
  animate,
  clamp,
  useReducedMotion,
  type AnimationPlaybackControls,
  type Transition,
} from "motion/react";

import { clampFraction } from "@/util/fraction";

import { OverlayContentProvider, useOverlayRoot } from "./Overlay";
import { useEventCallback } from "./useEventCallback";

/**
 * A height the sheet rests at. `content` fits what the sheet holds (up to
 * `large`), `large` leaves a strip of the page above it, `full` covers the
 * screen.
 */
export type BottomSheetDetent = "content" | "large" | "full";

const LARGE_FRACTION = 0.88;

const detentHeights: Record<Exclude<BottomSheetDetent, "content">, string> = {
  large: `${LARGE_FRACTION * 100}dvh`,
  full: "100dvh",
};

const RADIUS = 20;
/** Over this last stretch before the top of the screen, the corners square. */
const RADIUS_FADE_DISTANCE = 32;
/** Travel under which a press on the handle is a tap. */
const DRAG_SLOP = 4;
/** The window the release velocity is measured over. */
const VELOCITY_WINDOW_MS = 100;
/** A finger still for this long before lifting releases at rest. */
const VELOCITY_STALE_MS = 60;
/** iOS scroll views decelerate at this rate per ms: where a flick would land. */
const DECELERATION_RATE = 0.998;

const openTransition: Transition = {
  type: "spring",
  visualDuration: 0.4,
  bounce: 0.12,
};
const closeTransition: Transition = {
  type: "spring",
  visualDuration: 0.3,
  bounce: 0,
};
const reducedTransition: Transition = { duration: 0 };

/**
 * A modal panel sliding up from the bottom edge, for surfaces that are
 * sidebars on desktop. Built on the same Base UI primitives as `Modal` so
 * dismissal (Escape, backdrop) and focus behave the same.
 *
 * It moves only from its top: the handle, and any element marked
 * `data-sheet-drag` (a header, with `touch-none`). The content scrolls and
 * never moves the sheet. Released, it springs to the nearest of its
 * `detents`, or closes, carrying the finger's velocity; tapping the handle
 * steps between detents.
 */
export function BottomSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  "aria-label": string;
  children: ReactNode;
  /** Where the sheet can rest, lowest first. It opens at the first one. */
  detents?: BottomSheetDetent[];
}) {
  const { open, onOpenChange, detents = ["content"] } = props;
  // Base UI unmounts the popup the moment it closes, unless a CSS animation
  // runs on it. The exit here is a spring driven from JS, so the dialog stays
  // open underneath until the spring has played out.
  const [present, setPresent] = useState(open);
  if (open && !present) {
    setPresent(true);
  }
  const sheet = useSheetMotion({
    open,
    detents,
    onOpenChange,
    onExited: () => setPresent(false),
  });
  // The same overlay contract as `Modal` / `Popover`, so content written for
  // a dialog (`useOverlayTriggerState().close()`) works unchanged in a sheet.
  const { state: overlayState } = useOverlayRoot({ open, onOpenChange });
  const canStep = detents.length > 1;
  return (
    <BaseDialog.Root open={present} onOpenChange={onOpenChange} modal>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop
          ref={sheet.backdropRef}
          // Darker than a modal's and not blurred: the page under a sheet
          // stays readable, and the sheet is what stands out.
          className="z-dialog fixed inset-0 bg-black/40"
        />
        <BaseDialog.Viewport
          ref={sheet.viewportRef}
          className="z-dialog fixed inset-x-0 top-0 flex h-dvh flex-col justify-end"
        >
          <BaseDialog.Popup
            ref={sheet.popupRef}
            aria-label={props["aria-label"]}
            // Same load-bearing marker as `Modal`: the build hotkeys treat
            // events from inside it as belonging to the dialog.
            data-modal=""
            initialFocus={sheet.focusRef}
            onPointerDown={sheet.onPointerDown}
            className="group/sheet bg-app flex flex-col overflow-hidden overscroll-contain rounded-t-[20px] pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_30px_rgb(0_0_0/0.2)] outline-none"
          >
            {canStep ? (
              <button
                type="button"
                data-sheet-handle=""
                aria-label={sheet.isExpanded ? "Collapse" : "Expand"}
                onClick={sheet.onHandleClick}
                className={handleClassName}
              >
                <HandleBar />
              </button>
            ) : (
              <div data-sheet-handle="" className={handleClassName}>
                <HandleBar />
              </div>
            )}
            <OverlayContentProvider state={overlayState}>
              {props.children}
            </OverlayContentProvider>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

// `touch-action: none` so pointer events keep flowing while the sheet is
// dragged: without it the browser takes the gesture for a scroll.
const handleClassName =
  "flex h-5 shrink-0 cursor-grab touch-none items-center justify-center select-none group-data-dragging/sheet:cursor-grabbing";

function HandleBar() {
  return (
    <span
      aria-hidden
      className="bg-active h-1 w-9 rounded-full transition-colors group-data-dragging/sheet:bg-(--gray-8)"
    />
  );
}

type Layout = {
  /** Visible height of each detent, in the order of `detents`. */
  heights: number[];
  lowest: number;
  highest: number;
  screen: number;
};

type Sample = { time: number; y: number };

/**
 * The sheet's position as one number, its visible height, written straight
 * to the DOM on every frame. Between detents the panel is resized, so the
 * bottom of its content (a footer, the end of a list) stays on screen; under
 * the lowest one it slides down whole.
 */
function useSheetMotion(options: {
  open: boolean;
  detents: BottomSheetDetent[];
  onOpenChange: (open: boolean) => void;
  onExited: () => void;
}) {
  const { open, detents } = options;
  const reducedMotion = useReducedMotion();
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  const focusRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const valueRef = useRef(0);
  const controlsRef = useRef<AnimationPlaybackControls | null>(null);
  const [restIndex, setRestIndex] = useState(0);
  const closingRef = useRef(false);
  const pressedRef = useRef(false);
  /** A drag ends over the handle and clicks it: that click is not a tap. */
  const suppressClickRef = useRef(false);

  const popupRef = useCallback((node: HTMLDivElement | null) => {
    focusRef.current = node;
    if (node) {
      // Out of sight until the open spring takes it, so the first frame does
      // not show the sheet already in place.
      node.style.transform = "translateY(100%)";
    }
    setPopup(node);
  }, []);

  const measure = useEventCallback((node: HTMLDivElement): Layout => {
    const viewport = viewportRef.current;
    invariant(viewport, "The sheet was measured before its viewport mounted");
    const screen = viewport.clientHeight;
    const large = screen * LARGE_FRACTION;
    const heights = detents.map((detent) => {
      switch (detent) {
        case "full":
          return screen;
        case "large":
          return large;
        case "content": {
          const { height, maxHeight } = node.style;
          node.style.height = "auto";
          node.style.maxHeight = `${large}px`;
          const natural = node.offsetHeight;
          node.style.height = height;
          node.style.maxHeight = maxHeight;
          return natural;
        }
      }
    });
    return {
      heights,
      lowest: Math.min(...heights),
      highest: Math.max(...heights),
      screen,
    };
  });

  const apply = (node: HTMLDivElement, layout: Layout, value: number) => {
    node.style.height = `${clamp(layout.lowest, layout.screen, value)}px`;
    node.style.maxHeight = "none";
    node.style.transform =
      value < layout.lowest ? `translateY(${layout.lowest - value}px)` : "";
    setRadius(
      node,
      RADIUS * clampFraction((layout.screen - value) / RADIUS_FADE_DISTANCE),
    );
    if (backdropRef.current) {
      backdropRef.current.style.opacity = String(
        clampFraction(value / layout.lowest),
      );
    }
  };

  /** At rest the height is in CSS units again, so it follows the viewport. */
  const rest = useEventCallback((node: HTMLDivElement, index: number) => {
    const detent = detents[index];
    invariant(detent, "The sheet came to rest outside of its detents");
    node.style.height = detent === "content" ? "" : detentHeights[detent];
    node.style.maxHeight = detent === "content" ? detentHeights.large : "none";
    node.style.transform = "";
    setRadius(node, detent === "full" ? 0 : RADIUS);
    if (backdropRef.current) {
      backdropRef.current.style.opacity = "";
    }
  });

  const animateTo = (
    node: HTMLDivElement,
    layout: Layout,
    target: number,
    transition: Transition,
    velocity: number,
    onComplete: () => void,
  ) => {
    controlsRef.current?.stop();
    // Placed now rather than on the first frame of the spring: this runs
    // before the paint that shows a freshly mounted sheet.
    apply(node, layout, valueRef.current);
    controlsRef.current = animate(valueRef.current, target, {
      ...(reducedMotion ? reducedTransition : transition),
      velocity,
      onUpdate: (latest) => {
        valueRef.current = latest;
        apply(node, layout, latest);
      },
      onComplete,
    });
  };

  const snapTo = useEventCallback(
    (node: HTMLDivElement, layout: Layout, index: number, velocity: number) => {
      const target = layout.heights[index];
      invariant(target !== undefined, "The sheet snapped outside its detents");
      setRestIndex(index);
      animateTo(node, layout, target, openTransition, velocity, () =>
        rest(node, index),
      );
    },
  );

  /** Back to where it rests, after a press that stopped it. */
  const snapToRest = useEventCallback((node: HTMLDivElement, layout: Layout) =>
    snapTo(node, layout, restIndex, 0),
  );

  const close = useEventCallback(
    (node: HTMLDivElement, layout: Layout, velocity: number) => {
      closingRef.current = true;
      animateTo(node, layout, 0, closeTransition, velocity, () => {
        // Its callbacks hold the sheet, which is about to leave the DOM.
        controlsRef.current = null;
        // Opened again, it starts from its first detent.
        setRestIndex(0);
        options.onExited();
      });
    },
  );

  // A layout effect: a sheet that just mounted is placed before it is seen.
  useLayoutEffect(() => {
    if (!popup) {
      return;
    }
    if (open) {
      closingRef.current = false;
      snapToRest(popup, measure(popup));
    } else if (!closingRef.current) {
      close(popup, measure(popup), 0);
    }
  }, [open, popup, measure, snapToRest, close]);

  const settle = (node: HTMLDivElement, layout: Layout, velocity: number) => {
    const projected = valueRef.current + project(velocity);
    const target = [0, ...layout.heights].reduce((best, candidate) =>
      Math.abs(candidate - projected) < Math.abs(best - projected)
        ? candidate
        : best,
    );
    if (target === 0) {
      close(node, layout, velocity);
      options.onOpenChange(false);
      return;
    }
    snapTo(node, layout, layout.heights.indexOf(target), velocity);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const node = popup;
    invariant(node, "The sheet was pressed before it mounted");
    if (
      closingRef.current ||
      pressedRef.current ||
      (event.pointerType === "mouse" && event.button !== 0) ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    const handle = event.target.closest<HTMLElement>("[data-sheet-handle]");
    const region =
      handle ?? event.target.closest<HTMLElement>("[data-sheet-drag]");
    if (
      !region ||
      !node.contains(region) ||
      // In a header, the buttons and tabs keep their press.
      (!handle && event.target.closest(interactiveSelector))
    ) {
      return;
    }
    // Caught mid-spring, the sheet stays under the finger.
    controlsRef.current?.stop();
    const layout = measure(node);
    const { pointerId, clientY: startY } = event;
    const startValue = valueRef.current;
    let dragging = false;
    let samples: Sample[] = [{ time: performance.now(), y: startY }];
    pressedRef.current = true;
    region.setPointerCapture(pointerId);

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) {
        return;
      }
      const dy = moveEvent.clientY - startY;
      if (!dragging) {
        if (Math.abs(dy) < DRAG_SLOP) {
          return;
        }
        dragging = true;
        node.setAttribute("data-dragging", "");
      }
      const time = performance.now();
      samples = [
        ...samples.filter((sample) => time - sample.time <= VELOCITY_WINDOW_MS),
        { time, y: moveEvent.clientY },
      ];
      const raw = startValue - dy;
      const value =
        raw > layout.highest
          ? layout.highest + rubberBand(raw - layout.highest, layout.screen)
          : Math.max(raw, 0);
      valueRef.current = value;
      apply(node, layout, value);
    };
    const onEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) {
        return;
      }
      region.removeEventListener("pointermove", onMove);
      region.removeEventListener("pointerup", onEnd);
      region.removeEventListener("pointercancel", onEnd);
      pressedRef.current = false;
      node.removeAttribute("data-dragging");
      if (!dragging) {
        // A tap: let the spring it interrupted finish.
        snapToRest(node, layout);
        return;
      }
      suppressClickRef.current = true;
      // The sheet moves against the finger: down is a shrinking height.
      const velocity =
        endEvent.type === "pointercancel" ? 0 : -getReleaseVelocity(samples);
      settle(node, layout, velocity);
    };
    region.addEventListener("pointermove", onMove);
    region.addEventListener("pointerup", onEnd);
    region.addEventListener("pointercancel", onEnd);
  };

  const onHandleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    invariant(popup, "The handle was clicked before the sheet mounted");
    const next = restIndex + 1 < detents.length ? restIndex + 1 : restIndex - 1;
    snapTo(popup, measure(popup), next, 0);
  };

  return {
    popupRef,
    focusRef,
    backdropRef,
    viewportRef,
    onPointerDown,
    onHandleClick,
    isExpanded: restIndex === detents.length - 1,
  };
}

function setRadius(node: HTMLElement, radius: number) {
  node.style.borderTopLeftRadius = `${radius}px`;
  node.style.borderTopRightRadius = `${radius}px`;
}

const interactiveSelector =
  "button, a, input, textarea, select, [role=tab], [contenteditable]";

/** Pulled past its highest detent, the sheet follows less and less. */
function rubberBand(overshoot: number, dimension: number) {
  return (1 - 1 / ((overshoot * 0.55) / dimension + 1)) * dimension;
}

/** Where momentum would carry the sheet, in px, from a velocity in px/s. */
function project(velocity: number) {
  return ((velocity / 1000) * DECELERATION_RATE) / (1 - DECELERATION_RATE);
}

/** Finger velocity at release in px/s, positive downwards. */
function getReleaseVelocity(samples: { time: number; y: number }[]) {
  const last = samples.at(-1);
  const first = samples[0];
  if (
    !last ||
    !first ||
    performance.now() - last.time > VELOCITY_STALE_MS ||
    last.time === first.time
  ) {
    return 0;
  }
  return ((last.y - first.y) / (last.time - first.time)) * 1000;
}
