import { createContext, use } from "react";

/**
 * Whether the snapshot viewer is hosted by the build page's phone layout. A
 * context rather than a media query read in place: the viewer is shared with
 * pages that keep the desktop width on a phone, where the query would lie.
 */
export const PhoneLayoutContext = createContext(false);

export function useIsPhoneLayout() {
  return use(PhoneLayoutContext);
}
