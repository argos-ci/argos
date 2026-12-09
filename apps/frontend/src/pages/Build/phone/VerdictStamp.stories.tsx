import type { Meta, StoryObj } from "@storybook/react-vite";
import { ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";

import { PhoneIconButton } from "@/ui/PhoneUI";

import { EvaluationStatus } from "../EvaluationStatus";
import { useVerdictStamp, VerdictStamp } from "./VerdictStamp";

const meta = {
  title: "Build/VerdictStamp",
  component: VerdictStamp,
  // Held still at its peak, as a screenshot catches it.
  render: (args) => (
    <div className="bg-ui relative h-80 w-80 *:*:animate-none!">
      <VerdictStamp {...args} />
    </div>
  ),
} satisfies Meta<typeof VerdictStamp>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Accepted: Story = {
  args: { verdict: EvaluationStatus.Accepted },
};

export const Rejected: Story = {
  args: { verdict: EvaluationStatus.Rejected },
};

/** Press a verdict to play the stamp. */
export const Playground: Story = {
  args: { verdict: EvaluationStatus.Accepted },
  render: function Render() {
    const [stamp, play] = useVerdictStamp();
    return (
      <div className="flex w-80 flex-col gap-3">
        <div className="bg-ui relative h-80">{stamp}</div>
        <div className="flex justify-end gap-1.5">
          <PhoneIconButton
            round
            wide
            filled
            tone="danger"
            aria-label="Reject"
            onClick={() => play(EvaluationStatus.Rejected)}
          >
            <ThumbsDownIcon />
          </PhoneIconButton>
          <PhoneIconButton
            round
            wide
            filled
            tone="success"
            aria-label="Accept"
            onClick={() => play(EvaluationStatus.Accepted)}
          >
            <ThumbsUpIcon />
          </PhoneIconButton>
        </div>
      </div>
    );
  },
};
