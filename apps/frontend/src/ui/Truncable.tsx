import { useEffect, useState } from "react";
import { invariant } from "@argos/util/invariant";
import { clsx } from "clsx";

import { Tooltip, type TooltipProps } from "./Tooltip";
import { useObjectRef } from "./useObjectRef";

export interface TruncableProps extends Omit<
  React.ComponentPropsWithRef<"div">,
  "children"
> {
  children: React.ReactNode;
  /**
   * Lines the text may take before it is cut.
   * @default 1
   */
  lines?: 1 | 2;
  tooltipProps?: Omit<TooltipProps, "content" | "children">;
}

export function Truncable({
  ref: propRef,
  children,
  lines = 1,
  tooltipProps,
  ...rest
}: TruncableProps) {
  const ref = useObjectRef(propRef);
  const [isEnabled, setIsEnabled] = useState(false);

  useEffect(() => {
    const element = ref.current;
    invariant(element);
    // The overflow can only be measured from the mounted DOM node, so it
    // cannot be derived during render.
    // oxlint-disable-next-line react/react-compiler
    setIsEnabled(
      element.scrollWidth > element.clientWidth ||
        // Text cut after several lines overflows downwards.
        (lines > 1 && element.scrollHeight > element.clientHeight),
    );
  }, [ref, lines]);

  return (
    <Tooltip content={isEnabled ? children : null} {...tooltipProps}>
      <div
        ref={ref}
        {...rest}
        className={clsx(
          { 1: "truncate", 2: "line-clamp-2 wrap-anywhere" }[lines],
          rest.className,
        )}
      >
        {children}
      </div>
    </Tooltip>
  );
}
