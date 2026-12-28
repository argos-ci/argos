import { clsx } from "clsx";
import { useAtomValue } from "jotai/react";

import { overlayColorAtom, overlayOpacityAtom } from "./OverlayStyle";
import { getAspectRatio } from "./ScreenshotPicture";

/**
 * How much of the overlay's opacity marks take: they cover text that has to
 * be read, on light and dark pages alike.
 */
const MARK_OPACITY = 0.4;

/**
 * The changed words of a screenshot, marked as with a highlighter. Over a
 * screenshot dimmed for the mask to stand out, `children` is the screenshot
 * again, undimmed: only the marked words of it show.
 */
export function ChangedWords(props: {
  /** An image of `size`, opaque where words are. */
  marksUrl: string;
  /** What the pane lays out, whose ratio its container may not have. */
  size: { width: number; height: number };
  className?: string | undefined;
  style?: Pick<React.CSSProperties, "clipPath"> | undefined;
  /** Kept mounted, but not painted. */
  hidden: boolean;
  children?: React.ReactNode;
}) {
  const { marksUrl, size, className, style, hidden, children } = props;
  const color = useAtomValue(overlayColorAtom);
  const opacity = useAtomValue(overlayOpacityAtom);
  return (
    <div
      className={clsx(
        "pointer-events-none absolute top-0 left-0 w-full",
        className,
      )}
      style={{
        ...style,
        aspectRatio: getAspectRatio(size),
        maskImage: `url("${marksUrl}")`,
        maskSize: "100% 100%",
        maskRepeat: "no-repeat",
        opacity: hidden ? 0 : 1,
      }}
    >
      {children}
      <div
        className="absolute inset-0"
        style={{ background: color, opacity: opacity * MARK_OPACITY }}
      />
    </div>
  );
}
