import { createContext, use } from "react";

/**
 * Whether the viewer is hosted by a phone layout: a build's or a shared
 * media's. A context rather than a media query read in place: the viewer and
 * its panels are also drawn by pages that keep the desktop width on a phone,
 * where the query would lie.
 */
export const PhoneLayoutContext = createContext(false);

export function useIsPhoneLayout() {
  return use(PhoneLayoutContext);
}
