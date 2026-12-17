import { atom } from "jotai";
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
