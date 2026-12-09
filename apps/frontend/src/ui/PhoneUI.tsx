import {
  useEffect,
  useState,
  type ComponentPropsWithRef,
  type ReactNode,
} from "react";
import { clsx } from "clsx";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  XIcon,
} from "lucide-react";

import { useOverlayTriggerState } from "@/ui/Dialog";
import { PillTab, TabList } from "@/ui/Tab";

/**
 * The touch vocabulary of the pages laid out for a phone around a picture: a
 * build's snapshot, a shared media. The desktop controls are sized for a
 * pointer and explained by tooltips; these are sized for a thumb and say what
 * they do, so they are drawn here rather than restyled there.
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

/**
 * The bar over the picture: the way out on the left, what is on screen in the
 * middle, the way to what is known about it on the right.
 */
export function PhoneTitleBar(props: {
  leading: ReactNode;
  /** A {@link PhoneTitle}, or nothing when there is nothing on screen. */
  children?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div className="bg-app border-b-thin flex min-h-14 shrink-0 items-center gap-1.5 px-1.5 py-1">
      {props.leading}
      {props.children ?? <div className="flex-1" />}
      {props.trailing}
    </div>
  );
}

/**
 * The name of what is on screen, the page's heading, with where it stands
 * under it. When it belongs to a list, pressing it opens the list: the name is
 * the way to the others.
 */
export function PhoneTitle(props: {
  title: string;
  subtitle: ReactNode;
  /** Opens the list, which `label` names for a screen reader. */
  list?: { label: string; onOpen: () => void } | null;
}) {
  const { title, subtitle, list } = props;
  const text = (
    <span className="flex min-w-0 flex-1 flex-col gap-px">
      {/* Up to two lines, broken anywhere: a name is often a path or a file
          name, and its end is the part that tells two of them apart. */}
      <span
        role="heading"
        aria-level={1}
        className="text-default line-clamp-2 text-sm leading-[1.125rem] font-semibold break-all"
      >
        {title}
      </span>
      <span className="text-low text-xs leading-4">{subtitle}</span>
    </span>
  );
  if (!list) {
    return <div className="flex min-w-0 flex-1 px-1.5 py-0.5">{text}</div>;
  }
  return (
    <button
      type="button"
      aria-label={`${title}, ${list.label}`}
      className="focus-ring active:bg-hover -mx-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1 py-0.5 text-left"
      onClick={list.onOpen}
    >
      {text}
      <ChevronDownIcon className="text-low size-4 shrink-0" />
    </button>
  );
}

/**
 * What is pressed on every picture, under it: in the layout flow, so it never
 * covers what it acts on, and clear of the home indicator.
 */
export function PhoneDock(props: { children: ReactNode }) {
  return (
    <div className="bg-app border-t-thin flex shrink-0 items-center gap-1.5 px-3 pt-2.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
      {props.children}
    </div>
  );
}

/** How long the edge buttons stay drawn when they first show, in ms. */
const EDGE_HINT_DURATION = 1800;

export type PhoneEdgeTarget = { label: string; onPress: () => void };

/**
 * A button down each side of the picture, to the previous and the next item.
 * Nothing says the sides can be tapped, so they show themselves when they
 * first mount, then get out of the picture's way. Placed in a `relative` box
 * the picture fills.
 */
export function PhoneEdgeButtons(props: {
  previous: PhoneEdgeTarget | null;
  next: PhoneEdgeTarget | null;
  /**
   * The picture keeps a gutter on its left (a build's strip locating the
   * changes): the left button is widened to reach past it to the screen's edge.
   */
  leftGutter?: boolean;
}) {
  const { previous, next, leftGutter = false } = props;
  const [hinting, setHinting] = useState(true);
  useEffect(() => {
    const timeout = setTimeout(() => setHinting(false), EDGE_HINT_DURATION);
    return () => clearTimeout(timeout);
  }, []);
  return (
    <>
      {previous ? (
        <EdgeButton
          side="left"
          target={previous}
          hinting={hinting}
          wide={leftGutter}
        />
      ) : null}
      {next ? (
        <EdgeButton side="right" target={next} hinting={hinting} />
      ) : null}
    </>
  );
}

/**
 * A strip down one side of the picture. Invisible at rest so it hides nothing:
 * it is drawn while `hinting`, and for as long as it is pressed.
 */
function EdgeButton(props: {
  side: "left" | "right";
  target: PhoneEdgeTarget;
  hinting: boolean;
  /** Reaching past a gutter on the left. */
  wide?: boolean;
}) {
  const { side, target, hinting, wide } = props;
  const Icon = side === "left" ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      aria-label={target.label}
      onClick={target.onPress}
      className={clsx(
        "group/edge absolute inset-y-0 z-[5] flex py-2 select-none [-webkit-touch-callout:none]",
        side === "left"
          ? clsx("left-0", wide ? "w-14 pl-4" : "w-12 pl-2")
          : "right-0 w-12 pr-2",
      )}
    >
      {/* A flat panel in the app's own colour, so it reads as a control on
          any picture, dark or light. It is drawn on the picture's frame, with
          its corners, and its shadow falls on the picture: a filet alone is
          lost on a white screenshot. */}
      <span
        aria-hidden
        // Shown on a timer, then faded: a capture taken at the wrong moment
        // would catch it half there. Argos never draws it.
        data-visual-test="transparent"
        className={clsx(
          "bg-app/85 text-default flex flex-1 items-center justify-center transition-opacity duration-500 motion-reduce:transition-none group-active/edge:opacity-100 group-active/edge:duration-0 [&_svg]:size-6",
          side === "left"
            ? "border-r-thin rounded-l-md shadow-[6px_0_12px_-4px_rgb(0_0_0/0.18)]"
            : "border-l-thin rounded-r-md shadow-[-6px_0_12px_-4px_rgb(0_0_0/0.18)]",
          hinting ? "opacity-100" : "opacity-0",
        )}
      >
        <Icon />
      </span>
    </button>
  );
}

/**
 * The tabs of a sheet that holds a desktop sidebar's panels. The desktop pills
 * are sized for a mouse: here each tab takes its share of the row, at touch
 * height.
 */
export function PhoneSheetTabList(props: {
  "aria-label": string;
  tabs: ReadonlyArray<readonly [value: string, label: string]>;
}) {
  return (
    <TabList
      aria-label={props["aria-label"]}
      className="flex shrink-0 gap-2 px-4 pb-1"
    >
      {props.tabs.map(([value, label]) => (
        <PillTab
          key={value}
          value={value}
          className="flex-1 justify-center py-2.5! text-sm!"
        >
          {label}
        </PillTab>
      ))}
    </TabList>
  );
}

/** A tab panel of such a sheet: its panels, white, scrolling on their own. */
export const phoneSheetPanelClassName = clsx(
  whitePanelsClassName,
  "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain px-4 py-3",
);
