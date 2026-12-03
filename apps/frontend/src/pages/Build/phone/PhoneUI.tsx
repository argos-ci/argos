import type { ComponentPropsWithRef, ReactNode } from "react";
import { clsx } from "clsx";
import { XIcon } from "lucide-react";

import { useOverlayTriggerState } from "@/ui/Dialog";

/**
 * The touch vocabulary of the build page on a phone. The desktop controls are
 * sized for a pointer and explained by tooltips; these are sized for a thumb
 * and say what they do, so they are drawn here rather than restyled there.
 */

/** A surface that stands out of the page: white on the app's off-white. */
const surfaceClassName = "bg-white dark:bg-subtle border-thin";

type Tone = "neutral" | "primary" | "danger" | "success";

const pressedToneClassNames: Record<Tone, string> = {
  neutral: "aria-pressed:bg-ui",
  primary:
    "aria-pressed:bg-primary-app aria-pressed:border-primary aria-pressed:text-primary-low",
  danger:
    "text-danger-low aria-pressed:bg-danger-app aria-pressed:border-danger",
  success:
    "text-success-low aria-pressed:bg-success-app aria-pressed:border-success",
};

/**
 * An icon in a 44px target. Square with rounded corners for what sets how the
 * snapshot is read, `round` for what moves through the review and rules.
 */
export function PhoneIconButton(
  props: Omit<ComponentPropsWithRef<"button">, "aria-label"> & {
    "aria-label": string;
    tone?: Tone;
    round?: boolean;
    /** A wider target, for the two verdicts. */
    wide?: boolean;
  },
) {
  const { tone = "neutral", round, wide, className, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        surfaceClassName,
        "focus-ring active:bg-hover disabled:opacity-disabled flex shrink-0 items-center justify-center transition-colors [&_svg]:size-5",
        tone === "neutral" && "text-default",
        round ? "h-12 rounded-full" : "size-11 rounded-xl",
        round && (wide ? "w-17" : "w-12"),
        pressedToneClassNames[tone],
        className,
      )}
    />
  );
}

/** A full-width action in words: 48px, the primary one filled. */
export function PhoneButton(
  props: ComponentPropsWithRef<"button"> & { variant?: "primary" | "plain" },
) {
  const { variant = "plain", className, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        "focus-ring disabled:opacity-disabled flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold transition-colors",
        variant === "primary"
          ? "bg-primary-solid active:bg-primary-solid-active text-white"
          : clsx(surfaceClassName, "text-default active:bg-hover"),
        className,
      )}
    />
  );
}

/** The head of a sheet: what it is, and the way out. */
export function SheetHeader(props: { title: string; children?: ReactNode }) {
  const state = useOverlayTriggerState();
  return (
    <div className="flex shrink-0 items-center gap-1 pr-1.5 pb-1.5 pl-4">
      <h2 className="text-default flex-1 text-base font-semibold">
        {props.title}
      </h2>
      {props.children}
      <button
        type="button"
        aria-label="Close"
        onClick={() => state.close()}
        className="focus-ring text-default active:bg-hover flex size-11 items-center justify-center rounded-xl [&_svg]:size-5"
      >
        <XIcon />
      </button>
    </div>
  );
}
