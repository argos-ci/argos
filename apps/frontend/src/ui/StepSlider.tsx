import { Slider as BaseSlider } from "@base-ui/react/slider";
import { clsx } from "clsx";
import type { LucideIcon } from "lucide-react";

import { Tooltip, TooltipContainer, TooltipHeader } from "./Tooltip";

export type StepSliderStep<TValue extends string> = {
  value: TValue;
  label: string;
  description: string;
  icon: LucideIcon;
};

/**
 * A slider that stops on a few named steps, each labelled under the track with
 * an icon and described in a tooltip: how an ordered scale of presets is
 * offered. Clicking a label picks its step too.
 */
export function StepSlider<TValue extends string>(props: {
  steps: StepSliderStep<TValue>[];
  value: TValue;
  onValueChange: (value: TValue) => void;
  "aria-label": string;
  disabled?: boolean;
  /** Holds a step's tooltip open, for stories. */
  tooltipOpenFor?: TValue;
}) {
  const { steps, value, onValueChange, disabled, tooltipOpenFor } = props;
  const index = steps.findIndex((step) => step.value === value);
  const last = steps.length - 1;
  const select = (position: number) => {
    const step = steps[position];
    if (step) {
      onValueChange(step.value);
    }
  };

  return (
    <BaseSlider.Root
      value={index}
      min={0}
      max={last}
      step={1}
      disabled={disabled}
      onValueChange={select}
      className="data-disabled:opacity-disabled flex flex-col gap-1"
    >
      {/* The rail runs from the middle of the first label to the middle of the
          last, so each stop sits above its label. */}
      <div style={{ paddingInline: `calc(100% / ${steps.length * 2})` }}>
        <BaseSlider.Control className="relative h-6 w-full">
          <BaseSlider.Track className="absolute top-1/2 h-1 w-full -translate-y-1/2 rounded-sm bg-(--border-color-default)">
            {steps.map((step, position) => (
              <span
                key={step.value}
                aria-hidden="true"
                className="absolute top-1/2 size-2 -translate-1/2 rounded-full bg-(--border-color-default)"
                style={{ left: `${(position / last) * 100}%` }}
              />
            ))}
            <BaseSlider.Thumb
              getAriaLabel={() => props["aria-label"]}
              getAriaValueText={(_formatted, position) => {
                const step = steps[position];
                return step ? `${step.label}: ${step.description}` : "";
              }}
              className={clsx(
                "bg-primary-solid data-dragging:bg-primary-solid-active size-4 rounded-full shadow-sm",
                // The focusable element is the hidden input inside the thumb,
                // so the ring keys off that rather than the thumb itself.
                "has-[:focus-visible]:outline-1 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-(--violet-10)",
              )}
            />
          </BaseSlider.Track>
        </BaseSlider.Control>
      </div>
      <div
        className="grid"
        style={{
          gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))`,
        }}
      >
        {steps.map((step, position) => {
          const Icon = step.icon;
          const selected = position === index;
          return (
            <Tooltip
              key={step.value}
              {...(tooltipOpenFor === step.value && { open: true })}
              content={
                <TooltipContainer>
                  <TooltipHeader icon={Icon}>{step.label}</TooltipHeader>
                  <p>{step.description}</p>
                </TooltipContainer>
              }
            >
              {/* The thumb is the keyboard control: the labels are a shortcut
                  for the pointer. */}
              <button
                type="button"
                tabIndex={-1}
                disabled={disabled}
                onClick={() => select(position)}
                className={clsx(
                  "flex cursor-default flex-col items-center gap-1 rounded-md px-1 py-1.5 text-xs select-none",
                  "not-disabled:hover:bg-subtle",
                  selected ? "text-primary-low font-semibold" : "text-low",
                )}
              >
                <Icon className="size-4" />
                {step.label}
              </button>
            </Tooltip>
          );
        })}
      </div>
    </BaseSlider.Root>
  );
}
