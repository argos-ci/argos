import { atom } from "jotai";
import { useSetAtom } from "jotai/react";
import { atomWithStorage } from "jotai/utils";

const openPreferenceAtom = atomWithStorage<boolean>(
  "build.rightSidebar.open",
  true,
);

/**
 * Set when a link to a comment opens the sidebar. Kept out of the preference:
 * following a link must not reopen the sidebar on every later build.
 */
export const rightSidebarOpenedByLinkAtom = atom(false);

/** Writing it is the viewer's own choice, remembered across builds. */
export const rightSidebarOpenAtom = atom(
  (get) => get(openPreferenceAtom) || get(rightSidebarOpenedByLinkAtom),
  (_get, set, open: boolean) => {
    set(rightSidebarOpenedByLinkAtom, false);
    set(openPreferenceAtom, open);
  },
);

export type RightSidebarTab = "snapshot" | "review";

export const rightSidebarTabAtom = atomWithStorage<RightSidebarTab>(
  "build.rightSidebar.tab",
  "snapshot",
);

/**
 * Put the Review tab forward, leaving a closed sidebar closed.
 */
export function useSelectReviewTab() {
  const setTab = useSetAtom(rightSidebarTabAtom);
  return () => setTab("review");
}
