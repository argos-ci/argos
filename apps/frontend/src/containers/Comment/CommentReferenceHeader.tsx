import clsx from "clsx";

/**
 * Where a thread points, at the top of its card. The whole card shares the
 * navigation; this is the control a keyboard reaches.
 */
export function CommentReferenceHeader(props: {
  children: React.ReactNode;
  /** Accessible name, when the content doesn't say what pressing it does. */
  label?: string;
  /** `null` when the thread is already where it points. */
  onNavigate: (() => void) | null;
}) {
  const { children, label, onNavigate } = props;
  const className =
    "text-low flex w-full items-center gap-2 rounded-t-md px-2 py-1.5 text-left text-xs select-none";
  if (!onNavigate) {
    return <div className={className}>{children}</div>;
  }
  return (
    <button
      type="button"
      onClick={onNavigate}
      aria-label={label}
      // No hover style of its own: the surrounding card carries it.
      className={clsx(className, "focus-ring cursor-pointer")}
    >
      {children}
    </button>
  );
}
