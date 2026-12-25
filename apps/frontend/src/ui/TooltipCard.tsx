/**
 * The layout of a tooltip that introduces something linked, like a pull
 * request or a commit: an icon, a linked title with a low-key suffix, its
 * description, then a line of details.
 */
export function TooltipCard(props: {
  icon: React.ReactNode;
  title: React.ReactNode;
  /** Shown after the title, e.g. a number or a short SHA. */
  suffix?: React.ReactNode;
  href?: string | null;
  target?: string;
  /** Text under the title, e.g. the body of a commit message. */
  description?: React.ReactNode;
  details?: React.ReactNode;
}) {
  const { icon, title, suffix, href, target, description, details } = props;
  const label = (
    <>
      {title}
      {suffix ? (
        <>
          {" "}
          <span className="text-low font-normal">{suffix}</span>
        </>
      ) : null}
    </>
  );
  return (
    <div className="flex gap-2">
      <div className="flex h-lh shrink-0 items-center">{icon}</div>
      {/* `min-w-0` lets this column shrink to the tooltip's width. Without it
          the column keeps its max-content width, and the title runs past the
          rounded corner and is sliced off by the popup's `overflow-hidden`. */}
      <div className="min-w-0">
        <div>
          {/* The title wraps rather than truncating: the tooltip is where a
              title cut short elsewhere can be read in full. An inline element
              is padded only where it starts and ends, so
              `box-decoration-clone` gives each wrapped line the same indent
              as the first one and the details below. */}
          {href ? (
            <a
              href={href}
              target={target}
              rel={target === "_blank" ? "noopener noreferrer" : undefined}
              // The card is portaled out of the DOM but not out of the React
              // tree: a click would bubble on to a link around the trigger,
              // like a build list row, which opens its own page instead.
              onClick={(event) => {
                event.stopPropagation();
              }}
              className="hover:bg-hover rounded-sm box-decoration-clone px-1 wrap-break-word"
            >
              {label}
            </a>
          ) : (
            <span className="box-decoration-clone px-1 wrap-break-word">
              {label}
            </span>
          )}
        </div>
        {description ? (
          <div className="my-1 px-1 wrap-break-word">{description}</div>
        ) : null}
        {details ? (
          <div className="text-low flex items-center gap-1 px-1">{details}</div>
        ) : null}
      </div>
    </div>
  );
}
