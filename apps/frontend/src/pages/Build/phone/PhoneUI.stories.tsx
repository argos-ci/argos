import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  ArrowDownIcon,
  FlagIcon,
  ListIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react";

import { BottomSheet } from "@/ui/BottomSheet";
import { openOverlayParameters } from "@/ui/storyOverlay";
import { StoryTitle } from "@/ui/StoryTitle";

import {
  PhoneButton,
  PhoneChip,
  PhoneChipLabel,
  PhoneIconButton,
  SheetHeader,
} from "./PhoneUI";

const meta = {
  title: "Build/PhoneUI",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const IconButtons: Story = {
  render: () => (
    <div className="bg-app flex flex-col p-4">
      <StoryTitle>Square</StoryTitle>
      <div className="flex gap-2">
        <PhoneIconButton aria-label="Snapshots list">
          <ListIcon />
        </PhoneIconButton>
        <PhoneIconButton aria-label="Pressed" aria-pressed>
          <ListIcon />
        </PhoneIconButton>
        <PhoneIconButton aria-label="Disabled" disabled>
          <ListIcon />
        </PhoneIconButton>
      </div>
      <StoryTitle>Round</StoryTitle>
      <div className="flex gap-2">
        <PhoneIconButton round aria-label="Next snapshot">
          <ArrowDownIcon />
        </PhoneIconButton>
        <PhoneIconButton round aria-label="Ignored" aria-pressed>
          <FlagIcon />
        </PhoneIconButton>
        <PhoneIconButton round aria-label="Disabled" disabled>
          <ArrowDownIcon />
        </PhoneIconButton>
      </div>
      <StoryTitle>Ghost</StoryTitle>
      <div className="flex gap-2">
        <PhoneIconButton ghost aria-label="Details">
          <ListIcon />
        </PhoneIconButton>
      </div>
      <StoryTitle>Chips</StoryTitle>
      <div className="flex gap-2">
        <PhoneChip className="px-3">Changes</PhoneChip>
        <PhoneChip aria-label="Snapshots list">
          <ListIcon />
        </PhoneChip>
        <PhoneChipLabel className="px-3">Label</PhoneChipLabel>
      </div>
      <StoryTitle>Verdicts</StoryTitle>
      <div className="flex gap-2">
        <PhoneIconButton round wide filled tone="danger" aria-label="Reject">
          <ThumbsDownIcon />
        </PhoneIconButton>
        <PhoneIconButton round wide filled tone="success" aria-label="Accept">
          <ThumbsUpIcon />
        </PhoneIconButton>
      </div>
      <StoryTitle>Verdicts, pressed</StoryTitle>
      <div className="flex gap-2">
        <PhoneIconButton
          round
          wide
          filled
          tone="danger"
          aria-label="Rejected"
          aria-pressed
        >
          <ThumbsDownIcon />
        </PhoneIconButton>
        <PhoneIconButton
          round
          wide
          filled
          tone="success"
          aria-label="Accepted"
          aria-pressed
        >
          <ThumbsUpIcon />
        </PhoneIconButton>
      </div>
    </div>
  ),
};

export const Buttons: Story = {
  render: () => (
    <div className="bg-app flex max-w-sm flex-col gap-2 p-4">
      <PhoneButton variant="primary">Add to review</PhoneButton>
      <PhoneButton>Post comment</PhoneButton>
      <PhoneButton variant="primary" disabled>
        Add to review
      </PhoneButton>
      <PhoneButton disabled>Post comment</PhoneButton>
      <PhoneButton size="md">Medium</PhoneButton>
      <PhoneButton size="sm">Small</PhoneButton>
    </div>
  ),
};

/** The head of a sheet. */
export const Header: Story = {
  parameters: openOverlayParameters,
  render: () => (
    <BottomSheet open onOpenChange={() => {}} aria-label="Details">
      <SheetHeader title="Details" />
    </BottomSheet>
  ),
};
