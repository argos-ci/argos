import { useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router";

import { useResizeObserver } from "./useResizeObserver";

/**
 * Scrolls a row, when it scrolls at all, the least it takes from `from` for
 * its selected item to show.
 */
function revealSelected(
  row: HTMLElement | null,
  selector: string,
  from: "current" | "start",
) {
  const item = row?.querySelector<HTMLElement>(selector);
  if (!row || !item) {
    return;
  }
  const scrollLeft = from === "start" ? 0 : row.scrollLeft;
  if (item.offsetLeft < scrollLeft) {
    row.scrollLeft = item.offsetLeft;
  } else if (
    item.offsetLeft + item.offsetWidth >
    scrollLeft + row.clientWidth
  ) {
    row.scrollLeft = item.offsetLeft + item.offsetWidth - row.clientWidth;
  } else {
    row.scrollLeft = scrollLeft;
  }
}

/**
 * Keeps the selected item of a row that scrolls sideways in view, on a phone:
 * after each navigation, and when the row narrows, which a page that opts into
 * the phone layout does after it first rendered at the desktop width.
 *
 * The row must be the offset parent of its items (`relative`).
 */
export function useRevealSelected(selector: string) {
  const { pathname } = useLocation();
  const rowRef = useRef<HTMLElement>(null);
  // A resize starts over from the start of the row: the offset it had at
  // another width means nothing at this one, and kept, it would leave the row
  // scrolled after widening back (a narrow pass parks the selected item at the
  // left edge, hiding the items before it).
  const ref = useResizeObserver(
    () => revealSelected(rowRef.current, selector, "start"),
    rowRef,
  );
  useLayoutEffect(() => {
    revealSelected(rowRef.current, selector, "current");
  }, [pathname, selector]);
  return ref;
}
