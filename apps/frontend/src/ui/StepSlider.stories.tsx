import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { GaugeIcon, RabbitIcon, TurtleIcon } from "lucide-react";

import { StepSlider, type StepSliderStep } from "./StepSlider";
import { openOverlayParameters, OverlayStage } from "./storyOverlay";

type Speed = "slow" | "normal" | "fast";

const steps: StepSliderStep<Speed>[] = [
  {
    value: "slow",
    label: "Slow",
    description: "Takes its time, and never misses a step.",
    icon: TurtleIcon,
  },
  {
    value: "normal",
    label: "Normal",
    description: "The pace most people want.",
    icon: GaugeIcon,
  },
  {
    value: "fast",
    label: "Fast",
    description: "Gets there first, and skips a few steps.",
    icon: RabbitIcon,
  },
];

function Demo(props: {
  disabled?: boolean;
  tooltipOpenFor?: Speed;
  defaultValue?: Speed;
}) {
  const [value, setValue] = useState<Speed>(props.defaultValue ?? "normal");
  return (
    <div className="max-w-md">
      <StepSlider
        aria-label="Speed"
        steps={steps}
        value={value}
        onValueChange={setValue}
        disabled={props.disabled}
        tooltipOpenFor={props.tooltipOpenFor}
      />
    </div>
  );
}

const meta = {
  title: "UI/StepSlider",
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const LastStep: Story = { args: { defaultValue: "fast" } };

export const TooltipOpen: Story = {
  parameters: openOverlayParameters,
  args: { tooltipOpenFor: "fast" },
  render: (args) => (
    <OverlayStage>
      <Demo {...args} />
    </OverlayStage>
  ),
};

export const Disabled: Story = { args: { disabled: true } };
