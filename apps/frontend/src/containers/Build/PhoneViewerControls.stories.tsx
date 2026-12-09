import type { Meta, StoryObj } from "@storybook/react-vite";

import { MEDIA_SIDE_LABELS } from "@/containers/Media/MediaViewer";
import { PhoneDock } from "@/ui/PhoneUI";
import { StoryTitle } from "@/ui/StoryTitle";

import { BuildDiffHighlighterProvider } from "./BuildDiffHighlighterContext";
import { BUILD_SIDE_LABELS } from "./BuildViewMode";
import {
  PhoneCommentToolButton,
  PhoneHoldSideButton,
  PhoneNextChangeButton,
  PhoneOverlayToggle,
  PhoneSideMenu,
} from "./PhoneViewerControls";
import { ZoomerSyncProvider } from "./Zoomer";

const meta = {
  title: "Build/PhoneViewerControls",
  decorators: [
    (Story) => (
      <ZoomerSyncProvider id="story">
        <BuildDiffHighlighterProvider>
          <div className="flex max-w-sm flex-col gap-4">
            <Story />
          </div>
        </BuildDiffHighlighterProvider>
      </ZoomerSyncProvider>
    ),
  ],
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** The chip naming the side on screen, in a build's words and a pair's. */
export const SideMenu: Story = {
  render: () => (
    <>
      <StoryTitle>Build</StoryTitle>
      <div className="bg-ui flex gap-2 p-4">
        <PhoneSideMenu viewMode="changes" canBlend labels={BUILD_SIDE_LABELS} />
        <PhoneSideMenu
          viewMode="baseline"
          canBlend
          labels={BUILD_SIDE_LABELS}
        />
        <PhoneSideMenu viewMode="onion" canBlend labels={BUILD_SIDE_LABELS} />
      </div>
      <StoryTitle>Before and after</StoryTitle>
      <div className="bg-ui flex gap-2 p-4">
        <PhoneSideMenu viewMode="changes" canBlend labels={MEDIA_SIDE_LABELS} />
        <PhoneSideMenu
          viewMode="baseline"
          canBlend
          labels={MEDIA_SIDE_LABELS}
        />
      </div>
    </>
  ),
};

/**
 * The dock's controls for a picture with changes, before the changes are
 * located: the step waits for them.
 */
export const Dock: Story = {
  render: () => (
    <PhoneDock>
      <PhoneCommentToolButton />
      <PhoneNextChangeButton />
      <PhoneOverlayToggle />
      <PhoneHoldSideButton viewMode="changes" />
    </PhoneDock>
  ),
};
