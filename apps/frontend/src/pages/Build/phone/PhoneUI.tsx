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

/**
 * One choice among a few, all in view: a track, and a raised tile on the one
 * that is on. With `value` matching no option none is raised, which is how the
 * dock says that both sides of the comparison are on screen.
 */
export function Segmented<Value extends string>(props: {
  "aria-label": string;
  value: Value | null;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={props["aria-label"]}
      className={clsx(
        "bg-ui flex h-11 min-w-0 rounded-xl p-0.75",
        props.className,
      )}
    >
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={props.value === option.value}
          onClick={() => props.onChange(option.value)}
          className="focus-ring text-low aria-pressed:text-default dark:aria-pressed:bg-hover min-w-0 flex-1 rounded-[0.5625rem] px-1 text-sm font-medium transition-colors aria-pressed:bg-white aria-pressed:shadow-xs"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** The small title over a card of a sheet. */
export function PhoneSectionTitle(props: { children: ReactNode }) {
  return (
    <div className="text-low px-0.5 pt-0.5 text-xs font-semibold">
      {props.children}
    </div>
  );
}

/** A group of rows on one surface, hairlines between them. */
export function PhoneCard(props: { children: ReactNode; className?: string }) {
  return (
    <div
      className={clsx(
        surfaceClassName,
        "divide-y-thin flex shrink-0 flex-col overflow-hidden rounded-xl",
        props.className,
      )}
    >
      {props.children}
    </div>
  );
}

export const phoneRowClassName =
  "flex min-h-12 items-center gap-3 px-3.5 py-2 text-sm text-default";

/** What a setting is, an optional line under it, and its control. */
export function PhoneRow(props: {
  label: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx(phoneRowClassName, props.className)}>
      <div className="min-w-0 flex-1">
        <div className="font-medium">{props.label}</div>
        {props.hint ? (
          <div className="text-low text-xs">{props.hint}</div>
        ) : null}
      </div>
      {props.children}
    </div>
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
