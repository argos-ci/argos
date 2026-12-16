import { createContext, use, type ReactNode } from "react";
import { clsx } from "clsx";

import { Button, type ButtonProps } from "@/ui/Button";
import { ButtonGroup } from "@/ui/ButtonGroup";

const FramedToolbarContext = createContext(false);

/**
 * A bar framed on its own, like the one under a snapshot. Its `ToolbarButton`s
 * go without a border: the frame already sets them apart from the page.
 */
export function FramedToolbar(props: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <FramedToolbarContext value={true}>
      <div
        className={clsx(
          "bg-app border-thin flex items-center gap-3 rounded-full px-2 py-1.5 shadow-xs",
          props.className,
        )}
      >
        {props.children}
      </div>
    </FramedToolbarContext>
  );
}

/**
 * A button for the controls found both in a page's top bar, where a border is
 * what says it can be pressed, and in a `FramedToolbar`.
 */
export function ToolbarButton(props: ButtonProps) {
  const framed = use(FramedToolbarContext);
  const { variant = framed ? "ghost" : "secondary", ...rest } = props;
  return <Button variant={variant} {...rest} />;
}

/** Buttons that belong together: joined by their borders, or side by side. */
export function ToolbarButtonGroup(props: {
  children: ReactNode;
  "aria-busy"?: boolean;
}) {
  const framed = use(FramedToolbarContext);
  return framed ? (
    <div className="flex gap-0.5" {...props} />
  ) : (
    <ButtonGroup {...props} />
  );
}
