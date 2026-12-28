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
 * What new words are marked in. Those that are gone take the colour of the
 * overlay, which reviewers choose.
 */
const ADDED_COLOR = "#16B455";

function getMaskStyle(urls: ReadonlyArray<string>): React.CSSProperties {
  return {
    maskImage: urls.map((url) => `url("${url}")`).join(", "),
    maskSize: "100% 100%",
    maskRepeat: "no-repeat",
  };
}

/**
 * The changed words of a screenshot, marked as with a highlighter: new ones
 * in green, those that are gone in the overlay's colour. Over a screenshot
 * dimmed for the mask to stand out, `children` is the screenshot again,
 * undimmed: only the marked words of it show.
 */
export function ChangedWords(props: {
  /** An image of `size`, opaque where words are gone. */
  goneUrl: string | null;
  /** The same for new words. */
  addedUrl: string | null;
  /** What the pane lays out, whose ratio its container may not have. */
  size: { width: number; height: number };
  className?: string | undefined;
  style?: Pick<React.CSSProperties, "clipPath"> | undefined;
  /** Kept mounted, but not painted. */
  hidden: boolean;
  children?: React.ReactNode;
}) {
  const { goneUrl, addedUrl, size, className, style, hidden, children } = props;
  const overlayColor = useAtomValue(overlayColorAtom);
  const opacity = useAtomValue(overlayOpacityAtom);
  const marks = [
    { url: goneUrl, color: overlayColor },
    { url: addedUrl, color: ADDED_COLOR },
  ].flatMap(({ url, color }) => (url ? [{ url, color }] : []));
  return (
    <div
      className={clsx(
        "pointer-events-none absolute top-0 left-0 w-full",
        className,
      )}
      style={{
        ...style,
        aspectRatio: getAspectRatio(size),
        opacity: hidden ? 0 : 1,
      }}
    >
      {children && (
        <div
          className="absolute inset-0"
          style={getMaskStyle(marks.map(({ url }) => url))}
        >
          {children}
        </div>
      )}
      {marks.map(({ url, color }) => (
        <div
          key={url}
          className="absolute inset-0"
          style={{
            ...getMaskStyle([url]),
            background: color,
            opacity: opacity * MARK_OPACITY,
          }}
        />
      ))}
    </div>
  );
}
