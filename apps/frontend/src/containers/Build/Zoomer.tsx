import {
  createContext,
  memo,
  startTransition,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { invariant } from "@argos/util/invariant";
import clsx from "clsx";
import { interpolate } from "d3-interpolate";
import { pointer, select, Selection } from "d3-selection";
import { transition } from "d3-transition";
import { zoom, ZoomBehavior, zoomIdentity, ZoomTransform } from "d3-zoom";
import { MaximizeIcon, MinusIcon, PlusIcon } from "lucide-react";

import { Button } from "@/ui/Button";
import { HotkeyTooltip } from "@/ui/HotkeyTooltip";
import { Tooltip } from "@/ui/Tooltip";
import { useObjectRef } from "@/ui/useObjectRef";
import { useResizeObserver } from "@/ui/useResizeObserver";

import { useBuildHotkey } from "./BuildHotkeys";
import { useIsPhoneLayout } from "./PhoneLayout";
import { useScaleContext } from "./ScaleContext";

/** The content-box size of a {@link ZoomPane}, used to position overlays. */
export type PaneSize = { width: number; height: number };

type ZoomPaneEvent = {
  state: Transform;
};

type ZoomPaneListener = {
  fn: (event: ZoomPaneEvent) => void;
  ignoreUpdate: boolean;
};

const MIN_ZOOM_SCALE = 0.1;
const MAX_ZOOM_SCALE = 96;

const isWrappedWithClass = (event: any, className: string | undefined) =>
  Boolean(event.target.closest(`.${className}`));

const ZOOMER_CONTROLS_CLASS = "zoomer-controls";

/**
 * Elements drawn over the image that handle their own pointer and wheel events
 * (comment pins, the comment prompt and threads). Marking them with this class
 * stops d3 from starting a pan/zoom from them, so a drag selects text and a
 * scroll scrolls the popover instead of moving the image.
 */
export const ZOOMER_OVERLAY_INTERACTIVE_CLASS = "zoomer-overlay-interactive";

/**
 * Overlays that handle the wheel themselves, typically because they scroll.
 * Kept separate from {@link ZOOMER_OVERLAY_INTERACTIVE_CLASS}: an overlay can
 * need to swallow drags without giving up zooming the screenshot under it.
 */
export const ZOOMER_OVERLAY_SCROLLABLE_CLASS = "zoomer-overlay-scrollable";

class Zoomer {
  zoom: ZoomBehavior<Element, unknown>;
  selection: Selection<Element, unknown, null, undefined>;
  listeners: ZoomPaneListener[];

  constructor(
    element: Element,
    scales: {
      minScale: number;
      maxScale: number;
    },
    options?: { doubleTapResets?: boolean },
  ) {
    this.listeners = [];
    this.zoom = zoom()
      .scaleExtent([scales.minScale, scales.maxScale])
      .filter((event: any) => {
        if (
          isWrappedWithClass(event, ZOOMER_CONTROLS_CLASS) ||
          isWrappedWithClass(event, ZOOMER_OVERLAY_INTERACTIVE_CLASS)
        ) {
          return false;
        }

        // default filter for d3-zoom
        return (!event.ctrlKey || event.type === "wheel") && !event.button;
      });

    this.zoom.on("zoom", (event) => {
      const state: Transform = {
        scale: event.transform.k,
        x: event.transform.x,
        y: event.transform.y,
      };

      this.listeners.forEach((listener) => {
        listener.fn({ state });
      });
    });
    this.selection = select(element);

    this.selection.call(this.zoom);

    if (options?.doubleTapResets) {
      // d3 runs this handler for a double tap as well as a double click. On a
      // phone it gives the whole screenshot back when the view has moved, and
      // zooms in as usual from there.
      const zoomIn = this.selection.on("dblclick.zoom");
      this.selection.on(
        "dblclick.zoom",
        (event: MouseEvent, datum: unknown) => {
          const { scale, x, y } = this.getTransform();
          if (scale !== 1 || x !== 0 || y !== 0) {
            this.reset();
            return;
          }
          zoomIn?.call(element, event, datum);
        },
      );
    }

    this.selection.on(
      "wheel.zoom",
      (event: any) => {
        // Let scrollable overlays (comment prompt/threads) scroll themselves.
        // Other interactive overlays still zoom the screenshot under them,
        // rather than letting the browser zoom the whole page.
        if (isWrappedWithClass(event, ZOOMER_OVERLAY_SCROLLABLE_CLASS)) {
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();

        const currentZoom = this.selection.property("__zoom").k || 1;

        if (event.ctrlKey || event.metaKey) {
          const point = pointer(event);
          // taken from https://github.com/d3/d3-zoom/blob/master/src/zoom.js
          const pinchDelta =
            -event.deltaY *
            (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.01) *
            2;
          const zoom = currentZoom * Math.pow(2, pinchDelta);
          this.zoom.scaleTo(this.selection, zoom, point);

          return;
        }

        // increase scroll speed in firefox
        // firefox: deltaMode === 1; chrome: deltaMode === 0
        const deltaNormalize = event.deltaMode === 1 ? 20 : 1;
        const deltaX = event.deltaX * deltaNormalize;
        const deltaY = event.deltaY * deltaNormalize;

        this.zoom.translateBy(
          this.selection,
          -(deltaX / currentZoom) * 0.5,
          -(deltaY / currentZoom) * 0.5,
        );
      },
      { passive: false },
    );
  }

  update(state: Transform): void {
    const listeners = this.listeners;
    this.listeners = this.listeners.filter((l) => !l.ignoreUpdate);

    this.zoom.transform(
      this.selection,
      zoomIdentity.translate(state.x, state.y).scale(state.scale),
    );

    this.listeners = listeners;
  }

  reset(): void {
    this.zoom.transform(this.selection, zoomIdentity);
  }

  zoomIn(): void {
    this.zoom.scaleBy(this.selection, 1.2);
  }

  zoomOut(): void {
    this.zoom.scaleBy(this.selection, 1 / 1.2);
  }

  getTransform(): Transform {
    const t = this.selection.property("__zoom");
    return {
      scale: t.k,
      x: t.x,
      y: t.y,
    };
  }

  subscribe(
    fn: ZoomPaneListener["fn"],
    options?: {
      ignoreUpdate?: boolean;
    },
  ): () => void {
    const desc: ZoomPaneListener = {
      fn,
      ignoreUpdate: Boolean(options?.ignoreUpdate),
    };
    this.listeners.push(desc);
    const unsubscribe = () => {
      this.listeners = this.listeners.filter((l) => l !== desc);
    };
    return unsubscribe;
  }
}

type ZoomerSyncCallback = (transform: Transform) => void;

type ZoomerSyncContextValue = {
  register: (instance: Zoomer) => () => void;
  subscribe: (callback: ZoomerSyncCallback) => () => void;
  getInitialTransform: () => Transform;
  reset: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomTo: (
    rect: {
      x: number;
      y: number;
      width: number;
      height: number;
    },
    options?: { maxScale?: number },
  ) => void;
};

const ZoomerSyncContext = createContext<ZoomerSyncContextValue | null>(null);

const initialTransform = { scale: 1, x: 0, y: 0 };

export function ZoomerSyncProvider(props: {
  children: React.ReactNode;
  id: string;
}) {
  const refInstances = useRef<Zoomer[]>([]);
  const subscribersRef = useRef<ZoomerSyncCallback[]>([]);
  const transformRef = useRef<Transform>(initialTransform);
  const subscribe = useCallback((callback: ZoomerSyncCallback) => {
    const handler = (transform: Transform) => {
      callback(transform);
    };
    subscribersRef.current.push(handler);
    return () => {
      subscribersRef.current = subscribersRef.current.filter(
        (f) => f !== handler,
      );
    };
  }, []);
  const register = useCallback((zoomer: Zoomer) => {
    refInstances.current.push(zoomer);
    const unsubscribe = zoomer.subscribe(
      (event) => {
        transformRef.current = event.state;
        refInstances.current.forEach((i) => {
          if (i !== zoomer) {
            i.update(event.state);
          }
        });
        subscribersRef.current.forEach((fn) => {
          fn(event.state);
        });
      },
      { ignoreUpdate: true },
    );
    return () => {
      unsubscribe();
      refInstances.current = refInstances.current.filter((i) => i !== zoomer);
    };
  }, []);
  const reset = useCallback(() => {
    refInstances.current.forEach((i) => i.reset());
    transformRef.current = initialTransform;
    subscribersRef.current.forEach((fn) => {
      fn(initialTransform);
    });
  }, []);
  useEffect(() => {
    return reset;
  }, [props.id, reset]);
  const getInitialTransform = useCallback(() => {
    return transformRef.current;
  }, []);
  const zoomIn = useCallback(() => {
    refInstances.current.forEach((i) => i.zoomIn());
  }, []);
  const zoomOut = useCallback(() => {
    refInstances.current.forEach((i) => i.zoomOut());
  }, []);

  /**
   * Zoom to a specific point and scale.
   * Scale by keeping the point in the same position.
   */
  const zoomTo: ZoomerSyncContextValue["zoomTo"] = useCallback(
    (rect, options) => {
      const maxScale = options?.maxScale;
      refInstances.current.forEach((i) => {
        // A pane that is mounted but not shown (the side a phone is not
        // looking at) has no size to fit the area into: its scale would come
        // out as zero and be synced to the pane on screen. It follows instead.
        const node = i.selection.node();
        if (!node || node.clientWidth === 0 || node.clientHeight === 0) {
          return;
        }
        const t = i.selection.transition(transition().duration(400));

        i.zoom.interpolate(interpolate).transform(t, function () {
          const k = Math.min(
            i.zoom.scaleExtent()[1],
            0.5 /
              Math.max(
                rect.width / this.clientWidth,
                rect.height / this.clientHeight,
              ),
            maxScale ?? i.zoom.scaleExtent()[1],
          );
          return translateTo(
            this,
            rect.x + rect.width / 2,
            rect.y + rect.height / 2,
            scaleTo(this, k),
          );
        });
      });
    },
    [],
  );
  const value = useMemo(
    (): ZoomerSyncContextValue => ({
      register,
      subscribe,
      getInitialTransform,
      reset,
      zoomIn,
      zoomOut,
      zoomTo,
    }),
    [register, subscribe, getInitialTransform, reset, zoomIn, zoomOut, zoomTo],
  );
  return <ZoomerSyncContext value={value}>{props.children}</ZoomerSyncContext>;
}

export function useZoomerSyncContext() {
  const ctx = use(ZoomerSyncContext);
  invariant(ctx, "Missing ZoomerSyncProvider");
  return ctx;
}

/**
 * Hook to get the current transform of the zoomer.
 */
export function useZoomTransform() {
  const { subscribe, getInitialTransform } = useZoomerSyncContext();
  const [transform, setTransform] = useState(getInitialTransform);
  useLayoutEffect(() => {
    return subscribe((t) => {
      startTransition(() => {
        setTransform(t);
      });
    });
  }, [subscribe]);
  return transform;
}

/**
 * A value derived from the transform of the zoomer, which re-renders only
 * when it changes: unlike {@link useZoomTransform}, not on every frame of a
 * pan.
 */
export function useZoomTransformValue<T extends string | number | boolean>(
  select: (transform: Transform) => T,
): T {
  const { subscribe, getInitialTransform } = useZoomerSyncContext();
  return useSyncExternalStore(subscribe, () => select(getInitialTransform()));
}

type Transform = {
  scale: number;
  x: number;
  y: number;
};

type ZoomLimits = { maxReached: boolean; minReached: boolean };

const FitViewButton = memo(() => {
  const { reset } = useZoomerSyncContext();
  const hotkey = useBuildHotkey("fitView", reset, {
    preventDefault: true,
  });
  return (
    <HotkeyTooltip side="left" description="Fit view" keys={hotkey.displayKeys}>
      <Button variant="secondary" iconOnly onClick={reset}>
        <MaximizeIcon />
      </Button>
    </HotkeyTooltip>
  );
});

const ZoomInButton = memo((props: { disabled: boolean }) => {
  const { zoomIn } = useZoomerSyncContext();
  return (
    <Tooltip side="left" content="Zoom in">
      <Button
        variant="secondary"
        iconOnly
        onClick={zoomIn}
        disabled={props.disabled}
      >
        <PlusIcon />
      </Button>
    </Tooltip>
  );
});

const ZoomOutButton = memo((props: { disabled: boolean }) => {
  const { zoomOut } = useZoomerSyncContext();
  return (
    <Tooltip side="left" content="Zoom out">
      <Button
        variant="secondary"
        iconOnly
        onClick={zoomOut}
        disabled={props.disabled}
      >
        <MinusIcon />
      </Button>
    </Tooltip>
  );
});

export function ZoomPane(props: {
  children: React.ReactNode;
  dimensions: { width: number; height: number } | undefined;
  controls?: React.ReactNode;
  /**
   * Content drawn on top of the (transformed) image but outside its transform,
   * so it can position elements at fixed screen size against the live pane size.
   * Receives the pane's content-box size (null until first measured). The
   * wrapper is `pointer-events-none`; opt individual children back in. Events on
   * those children still bubble to the pane, so pan/zoom keep working.
   */
  overlay?: (paneSize: PaneSize | null) => React.ReactNode;
  /**
   * The pane's own chrome. `"app"` (default) is the build page's bordered
   * surface; `"bare"` draws none so a parent provides it — the media share
   * page puts the pane on a `MediaWell`.
   */
  surface?: "app" | "bare";
  ref?: React.Ref<HTMLDivElement>;
}) {
  const {
    dimensions,
    children,
    controls,
    overlay,
    surface = "app",
    ref,
  } = props;
  const paneRef = useObjectRef(ref);
  const layerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isPhone = useIsPhoneLayout();
  const { register, getInitialTransform } = useZoomerSyncContext();
  const [imgScale] = useScaleContext();
  const [zoomLimits, setZoomLimits] = useState<ZoomLimits>({
    maxReached: false,
    minReached: false,
  });
  const [paneSize, setPaneSize] = useState<PaneSize | null>(null);
  // Forwards the node to `paneRef` (for d3) while also observing its size so
  // overlays can map image coordinates onto the current pane.
  const setPaneNode = useResizeObserver((entry) => {
    startTransition(() => {
      setPaneSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
  }, paneRef);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    invariant(pane);

    // Compute the scales based on the dimensions of the image
    // to ensure that the scales are relative to the zoom on the image.
    const scales = (() => {
      const minScale = Math.min(MIN_ZOOM_SCALE, imgScale) / imgScale;
      const maxScale = MAX_ZOOM_SCALE / imgScale;
      return { minScale, maxScale };
    })();

    const zoomer = new Zoomer(pane, scales, { doubleTapResets: isPhone });

    // Written to the elements in the event that moved them, not through a
    // render: a pan stays on the frame it was made on, however busy React is.
    zoomer.subscribe((event) => {
      const { x, y, scale } = event.state;
      const layer = layerRef.current;
      const content = contentRef.current;
      // Unmounted: a `zoomTo` transition outlives the snapshot it started on.
      if (layer && content) {
        layer.style.transform = `translate(${x}px, ${y}px)`;
        content.style.transform = `scale(${scale})`;
      }
      const limits = {
        maxReached: event.state.scale >= scales.maxScale,
        minReached: event.state.scale <= scales.minScale,
      };
      setZoomLimits((previous) =>
        previous.maxReached === limits.maxReached &&
        previous.minReached === limits.minReached
          ? previous
          : limits,
      );
    });
    const initialTransform = getInitialTransform();
    zoomer.update(initialTransform);
    return register(zoomer);
  }, [register, getInitialTransform, dimensions, imgScale, paneRef, isPhone]);

  return (
    <div
      ref={setPaneNode}
      className={clsx(
        "group/pane relative flex min-h-0 flex-1 cursor-grab overflow-hidden select-none",
        // A bare pane draws no chrome at all — not even a radius: its host
        // (the media page's `MediaWell`) owns the border and the corner clip,
        // and a second rounding inside it would nick the ground through at
        // every corner.
        // The ground under the content, so a screenshot with alpha or white
        // edges ends somewhere known (see `MediaWell`, which is how the media
        // share page draws the same ground).
        surface === "app" &&
          "border-thin rounded-md bg-(--media-ground) shadow-xs",
      )}
    >
      {/* Panning moves a layer of its own, the pixels already drawn, instead
          of drawing the screenshots and their mask again on every frame, too
          slow for the GPU on a tall screenshot. The zoom is drawn into the
          layer, not applied to it: a browser keeps a `will-change` layer's
          pixels at the scale it first drew it at, so a zoomed layer shows
          the previous zoom's pixels stretched. */}
      <div
        ref={layerRef}
        className="flex min-h-0 min-w-0 flex-1 will-change-transform"
      >
        <div
          ref={contentRef}
          className="flex min-h-0 min-w-0 flex-1 origin-top-left justify-center"
        >
          {children}
        </div>
      </div>
      {overlay && (
        <div className="pointer-events-none absolute inset-0">
          {overlay(paneSize)}
        </div>
      )}
      {/* None on a phone: fitting the view is in the dock, pinching zooms,
          and copying or downloading an image is desk work. */}
      {controls && !isPhone && (
        <div className="opacity-0 transition group-focus-within/pane:opacity-100 group-hover/pane:opacity-100 group-has-[button[aria-expanded=true]]/pane:opacity-100">
          <div
            className={clsx(
              ZOOMER_CONTROLS_CLASS,
              "absolute right-2 bottom-2 flex flex-col items-center gap-1",
            )}
          >
            {controls}
            <FitViewButton />
            <ZoomInButton disabled={zoomLimits.maxReached} />
            <ZoomOutButton disabled={zoomLimits.minReached} />
          </div>
        </div>
      )}
    </div>
  );
}

function getElementTransform(element: Element): ZoomTransform {
  invariant(
    "__zoom" in element &&
      element.__zoom &&
      element.__zoom instanceof ZoomTransform,
  );
  return element.__zoom;
}

function translateTo(
  element: Element,
  x: number,
  y: number,
  t0: ZoomTransform = getElementTransform(element),
) {
  const e = extent(element);
  const p0 = centroid(e);
  return zoomIdentity.translate(p0[0], p0[1]).scale(t0.k).translate(-x, -y);
}

function scaleTo(
  element: Element,
  k: number,
  t0: ZoomTransform = getElementTransform(element),
) {
  const e = extent(element);
  const p0 = centroid(e);
  const p1 = t0.invert(p0);
  return translate(scale(t0, k), p0, p1);
}

function scale(transform: ZoomTransform, k: number): ZoomTransform {
  k = Math.max(MIN_ZOOM_SCALE, Math.min(MAX_ZOOM_SCALE, k));
  return k === transform.k
    ? transform
    : new ZoomTransform(k, transform.x, transform.y);
}

function translate(
  transform: ZoomTransform,
  p0: [number, number],
  p1: [number, number],
): ZoomTransform {
  const x = p0[0] - p1[0] * transform.k;
  const y = p0[1] - p1[1] * transform.k;
  return x === transform.x && y === transform.y
    ? transform
    : new ZoomTransform(transform.k, x, y);
}

function extent(e: Element): [[number, number], [number, number]] {
  return [
    [0, 0],
    [e.clientWidth, e.clientHeight],
  ];
}

function centroid(
  extent: [[number, number], [number, number]],
): [number, number] {
  return [
    (+extent[0][0] + +extent[1][0]) / 2,
    (+extent[0][1] + +extent[1][1]) / 2,
  ];
}
