import { MessageSquareIcon } from "lucide-react";
import { createPortal } from "react-dom";

import { AccountAvatar } from "@/containers/AccountAvatar";
import type { ScreenPoint } from "@/containers/Build/projection";

type Avatar = React.ComponentProps<typeof AccountAvatar>["avatar"];

/**
 * A static indicator for the comment being drafted, drawn at the click point with
 * the current user's avatar. It mirrors a `CommentMarker`'s collapsed (pin) look so
 * the spot reads as "your comment will go here". Portaled like the marker, so a
 * pin near the pane's edge is not cut by its `overflow-hidden`.
 *
 * Shared by a build's screenshot comments and an uploaded media's: a draft pin
 * means the same thing on both, and a second implementation of it would drift.
 */
export function CommentPin(props: {
  /** Anchor point (the pin's bottom-left tip) in viewport coordinates. */
  point: ScreenPoint;
  avatar: Avatar | null;
}) {
  const { point, avatar } = props;
  return createPortal(
    <div
      aria-hidden
      // Anchor the pin's bottom-left tip at the point, matching CommentMarker so
      // a draft pin doesn't jump when it becomes a real comment.
      style={{
        left: point.left,
        top: point.top,
        transform: "translateY(-100%)",
      }}
      className="bg-app border-primary rounded-chip pointer-events-none fixed z-50 flex size-9 items-center justify-center rounded-bl-none border shadow-md"
    >
      {avatar ? (
        <AccountAvatar avatar={avatar} className="size-7 rounded-full" />
      ) : (
        <MessageSquareIcon className="text-low size-4" />
      )}
    </div>,
    document.body,
  );
}
