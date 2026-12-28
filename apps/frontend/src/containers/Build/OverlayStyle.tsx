import { atom } from "jotai";
import { useAtomValue } from "jotai/react";

import { atomWithViewerPreference } from "./viewerPreference";

export const overlayColorAtom = atomWithViewerPreference(
  "preferences.overlay.color",
  "#FD3A4A",
);

export const overlayOpacityAtom = atomWithViewerPreference(
  "preferences.overlay.opacity",
  0.8,
);

export const overlayVisibleAtom = atomWithViewerPreference<boolean>(
  "preferences.overlay.visible",
  true,
);

export const layoutShiftVisibleAtom = atomWithViewerPreference<boolean>(
  "preferences.overlay.layoutShift",
  true,
);

/**
 * Whether the reviewer has reached for the layout shift toggle (pointed at it,
 * focused it or used it) in this visit. Until then, the mask the toggle would
 * swap in is not read ahead: most reviewers never turn it.
 */
export const layoutShiftToggleReachedAtom = atom(false);

export function useOverlayStyle(props: {
  src: string;
  /**
   * Images the size of the mask to intersect it with: only the mask's pixels
   * under the opaque ones of each are painted.
   */
  clipUrls?: ReadonlyArray<string | undefined>;
}) {
  const { src, clipUrls = [] } = props;
  const color = useAtomValue(overlayColorAtom);
  const opacity = useAtomValue(overlayOpacityAtom);
  return {
    background: color,
    maskImage: [
      `url(${src})`,
      ...clipUrls.flatMap((url) => (url ? [`url("${url}")`] : [])),
    ].join(", "),
    maskComposite: "intersect",
    maskSize: "100%",
    maskRepeat: "no-repeat",
    maskPosition: "center",
    display: "block",
    opacity,
  };
}
