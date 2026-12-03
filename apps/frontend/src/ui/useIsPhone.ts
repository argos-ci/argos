import { useSyncExternalStore } from "react";

// Below Tailwind's `md`, or a phone held in landscape: wider than 767px but
// still a phone, which a coarse pointer and a short viewport give away.
// Tablets keep the desktop layout: even in landscape their height clears
// 500px.
const QUERY = "(max-width: 767px), ((pointer: coarse) and (max-height: 500px))";

function subscribe(callback: () => void) {
  const mediaQuery = window.matchMedia(QUERY);
  mediaQuery.addEventListener("change", callback);
  return () => mediaQuery.removeEventListener("change", callback);
}

function getSnapshot() {
  return window.matchMedia(QUERY).matches;
}

/**
 * Whether the screen is a phone's, for the pages whose phone layout is a
 * different tree rather than the same one restyled. Only meaningful on a
 * route that renders at the device width (`responsiveRouteHandle`).
 */
export function useIsPhone() {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
