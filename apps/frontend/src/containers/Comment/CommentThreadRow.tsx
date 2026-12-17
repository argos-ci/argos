import clsx from "clsx";
import { motion } from "motion/react";

import { COLLAPSE_TRANSITION } from "./CommentCard";

/**
 * A comment thread in an activity feed, collapsing when it is deleted. It
 * carries its own top spacing (`className`), so the gap above shrinks with it.
 */
export function CommentThreadRow(props: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      className={clsx("pb-px", props.className)}
      style={{ overflowY: "clip" }}
      exit={{ height: 0, paddingTop: 0, opacity: 0 }}
      transition={COLLAPSE_TRANSITION}
    >
      {/* Wider than the activity column on purpose, flirting with the panel's
          edge: the card carries its own inset. */}
      <div className="-mx-2.5">{props.children}</div>
    </motion.div>
  );
}
