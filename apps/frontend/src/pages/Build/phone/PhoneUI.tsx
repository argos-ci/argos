import type { ComponentPropsWithRef } from "react";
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
// Every button here is `select-none`: a finger resting on a label, a counter
// above all, otherwise gets the system's offer to copy it.

/**
 * For a container on the app's off-white: the panels inside it turn white to
 * stand out the way the phone's own surfaces do.
 */
export const whitePanelsClassName =
  "dark:**:data-panel:bg-subtle **:data-panel:bg-white **:data-panel:shadow-none";

type Tone = "neutral" | "danger" | "success";

const toneClassNames: Record<Tone, string> = {
  neutral: "text-default enabled-active:bg-hover",
  danger: "text-danger-low enabled-active:bg-danger-ui",
  success: "text-success-low enabled-active:bg-success-ui",
};

const pressedToneClassNames: Record<Tone, string> = {
  neutral: "aria-pressed:bg-ui",
  danger: "aria-pressed:bg-danger-app aria-pressed:border-danger",
  success: "aria-pressed:bg-success-app aria-pressed:border-success",
};

/**
 * Pressed, a verdict fills with its color: the desktop's tint is too quiet to
 * read at a glance on a phone.
 */
const filledToneClassNames: Record<Tone, string> = {
  neutral: pressedToneClassNames.neutral,
  danger:
    "aria-pressed:bg-danger-solid aria-pressed:enabled-active:bg-danger-solid-active aria-pressed:border-transparent aria-pressed:text-white aria-pressed:[&_svg]:fill-current",
  success:
    "aria-pressed:bg-success-solid aria-pressed:enabled-active:bg-success-solid-active aria-pressed:border-transparent aria-pressed:text-white aria-pressed:[&_svg]:fill-current",
};

/**
 * An icon in a 44px target. Square with rounded corners for what sets how the
 * snapshot is read, `round` for what moves through the review and rules,
 * `ghost` for what sits in a bar and needs no surface of its own.
 */
export function PhoneIconButton(
  props: Omit<ComponentPropsWithRef<"button">, "aria-label"> & {
    "aria-label": string;
    tone?: Tone;
    round?: boolean;
    /** A wider target that gives way when the row runs short: the verdicts. */
    wide?: boolean;
    ghost?: boolean;
    /** Pressed, it fills with its tone: a verdict given. */
    filled?: boolean;
  },
) {
  const {
    tone = "neutral",
    round,
    wide,
    ghost,
    filled,
    className,
    ...rest
  } = props;
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        !ghost && surfaceClassName,
        // A round button stands alone: under the thumb it sinks, which shows
        // the press when the finger hides the button itself. The squares are
        // often joined to a neighbour and stay put.
        round && "enabled-active:scale-[0.92]",
        "focus-ring select-none [-webkit-touch-callout:none] disabled:opacity-disabled flex items-center justify-center transition-[color,background-color,border-color,scale] duration-150 ease-out [&_svg]:size-5",
        round ? "h-11 rounded-full" : "size-11 rounded-xl",
        round && wide ? "w-13 min-w-11" : "shrink-0",
        round && !wide && "w-11",
        toneClassNames[tone],
        filled ? filledToneClassNames[tone] : pressedToneClassNames[tone],
        className,
      )}
    />
  );
}

/** The pill everything floating on the picture is drawn as, 32px high. */
const chipClassName = clsx(
  surfaceClassName,
  "select-none [-webkit-touch-callout:none] text-default relative flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-full text-[13px] font-medium shadow-sm [&_svg]:size-4",
);

/**
 * A control floating on the picture: drawn small so it hides little of it,
 * with a 44px target around.
 */
export function PhoneChip(props: ComponentPropsWithRef<"button">) {
  const { className, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        chipClassName,
        "focus-ring active:bg-hover transition-colors before:absolute before:-inset-1.5",
        className,
      )}
    />
  );
}

/** What is said on the picture with nothing to press: a chip without target. */
export function PhoneChipLabel(props: ComponentPropsWithRef<"div">) {
  const { className, ...rest } = props;
  return <div {...rest} className={clsx(chipClassName, className)} />;
}

const buttonSizeClassNames = {
  lg: "h-12 text-[15px]",
  md: "h-11 text-[15px]",
  sm: "h-10 text-sm",
};

/** An action in words: 48px unless a `size` says less, the primary one filled. */
export function PhoneButton(
  props: ComponentPropsWithRef<"button"> & {
    variant?: "primary" | "plain";
    size?: keyof typeof buttonSizeClassNames;
  },
) {
  const { variant = "plain", size = "lg", className, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        "focus-ring select-none [-webkit-touch-callout:none] disabled:opacity-disabled flex shrink-0 items-center justify-center gap-2 rounded-xl px-4 font-semibold transition-colors",
        buttonSizeClassNames[size],
        variant === "primary"
          ? "bg-primary-solid active:bg-primary-solid-active text-white"
          : clsx(surfaceClassName, "text-default active:bg-hover"),
        className,
      )}
    />
  );
}

/**
 * The head of a sheet: what it is, and the way out. The sheet is dragged by
 * it, as by its handle.
 */
export function SheetHeader(props: { title: string }) {
  const state = useOverlayTriggerState();
  return (
    <div
      data-sheet-drag=""
      className="flex shrink-0 touch-none items-center gap-1 pr-1.5 pb-1.5 pl-4 select-none"
    >
      <h2 className="text-default flex-1 text-base font-semibold">
        {props.title}
      </h2>
      <PhoneIconButton ghost aria-label="Close" onClick={() => state.close()}>
        <XIcon />
      </PhoneIconButton>
    </div>
  );
}
