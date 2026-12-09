import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  ArrowDownIcon,
  ChevronLeftIcon,
  FlagIcon,
  InfoIcon,
  ListIcon,
  ShareIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react";

import { BottomSheet } from "@/ui/BottomSheet";
import { openOverlayParameters } from "@/ui/storyOverlay";
import { StoryTitle } from "@/ui/StoryTitle";
import { TabPanel, Tabs } from "@/ui/Tab";

import {
  PhoneButton,
  PhoneChip,
  PhoneChipLabel,
  PhoneDock,
  PhoneEdgeButtons,
  PhoneIconButton,
  PhoneSheetTabList,
  phoneSheetPanelClassName,
  PhoneTitle,
  PhoneTitleBar,
  SheetHeader,
} from "./PhoneUI";

const meta = {
  title: "UI/PhoneUI",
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

const back = (
  <PhoneIconButton ghost aria-label="Back">
    <ChevronLeftIcon />
  </PhoneIconButton>
);

const details = (
  <PhoneIconButton ghost aria-label="Details">
    <InfoIcon />
  </PhoneIconButton>
);

const noop = () => {};

/** The bar over the picture, in each of the ways a title reads. */
export const TitleBar: Story = {
  render: () => (
    <div className="flex max-w-sm flex-col gap-4">
      <StoryTitle>Opening a list</StoryTitle>
      <PhoneTitleBar leading={back} trailing={details}>
        <PhoneTitle
          title="checkout.png"
          subtitle="2 of 3 · v2 · 375×1024"
          list={{ label: "open the list", onOpen: noop }}
        />
      </PhoneTitleBar>
      <StoryTitle>On its own</StoryTitle>
      <PhoneTitleBar leading={back} trailing={details}>
        <PhoneTitle title="dashboard.png" subtitle="1440×900" />
      </PhoneTitleBar>
      <StoryTitle>Long name</StoryTitle>
      <PhoneTitleBar leading={back} trailing={details}>
        <PhoneTitle
          title="checkout/payment-form/with-saved-card-and-billing-address.png"
          subtitle="4 of 12 to review · Changed · 375px"
          list={{ label: "open the list", onOpen: noop }}
        />
      </PhoneTitleBar>
      <StoryTitle>Nothing on screen</StoryTitle>
      <PhoneTitleBar leading={back} />
    </div>
  ),
};

/** What is pressed on every picture, under it. */
export const Dock: Story = {
  render: () => (
    <div className="flex max-w-sm flex-col gap-4">
      <StoryTitle>Verdicts</StoryTitle>
      <PhoneDock>
        <PhoneButton size="md" className="flex-1">
          3 changes
        </PhoneButton>
        <PhoneIconButton aria-label="Hold">
          <ListIcon />
        </PhoneIconButton>
        <PhoneIconButton round wide filled tone="danger" aria-label="Reject">
          <ThumbsDownIcon />
        </PhoneIconButton>
        <PhoneIconButton round wide filled tone="success" aria-label="Accept">
          <ThumbsUpIcon />
        </PhoneIconButton>
      </PhoneDock>
      <StoryTitle>A single action</StoryTitle>
      <PhoneDock>
        <div className="flex-1" />
        <PhoneIconButton round aria-label="Share">
          <ShareIcon />
        </PhoneIconButton>
      </PhoneDock>
    </div>
  ),
};

/** The buttons down each side of the picture, drawn as they first show. */
export const EdgeButtons: Story = {
  render: () => (
    <div className="flex max-w-sm flex-col gap-4">
      <StoryTitle>Both ways</StoryTitle>
      <div className="bg-ui relative h-64">
        <PhoneEdgeButtons
          previous={{ label: "Previous", onPress: noop }}
          next={{ label: "Next", onPress: noop }}
        />
      </div>
      <StoryTitle>First, beside a gutter</StoryTitle>
      <div className="bg-ui relative h-64">
        <PhoneEdgeButtons
          leftGutter
          previous={null}
          next={{ label: "Next", onPress: noop }}
        />
      </div>
    </div>
  ),
};

/** A sheet's tabs, over a panel of white panels. */
export const SheetTabs: Story = {
  render: () => (
    <div className="bg-app flex h-96 max-w-sm flex-col pt-4">
      <Tabs defaultValue="media" className="flex min-h-0 flex-1 flex-col">
        <PhoneSheetTabList
          aria-label="Details"
          tabs={[
            ["media", "Media"],
            ["activity", "Activity"],
          ]}
        />
        <TabPanel value="media" className={phoneSheetPanelClassName}>
          <div data-panel="" className="rounded-lg p-4 text-sm">
            A panel
          </div>
        </TabPanel>
        <TabPanel value="activity" className={phoneSheetPanelClassName}>
          <div data-panel="" className="rounded-lg p-4 text-sm">
            Another panel
          </div>
        </TabPanel>
      </Tabs>
    </div>
  ),
};
