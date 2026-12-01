import type { Meta, StoryObj } from "@storybook/react-vite";

import { DiffConfigSource, DiffPreset } from "@/gql/graphql";
import { ChipContext } from "@/ui/Chip";
import {
  openOverlayParameters,
  OverlaySlot,
  OverlayStage,
} from "@/ui/storyOverlay";

import { CHIP_DEFAULTS } from "../MetadataSection";
import { DiffConfigRow } from "./DiffConfigRow";

const meta = {
  title: "Pages/Build/DiffConfigRow",
  component: DiffConfigRow,
  decorators: [
    (Story) => (
      <ChipContext value={CHIP_DEFAULTS}>
        <Story />
      </ChipContext>
    ),
  ],
  args: {
    diffConfig: { __typename: "DiffConfig", preset: DiffPreset.Strict },
    source: DiffConfigSource.Screenshot,
  },
} satisfies Meta<typeof DiffConfigRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Preset: Story = {
  render: (args) => (
    <div className="w-72 p-4">
      <DiffConfigRow {...args} />
    </div>
  ),
};

export const PresetTooltip: Story = {
  parameters: openOverlayParameters,
  args: { tooltipOpen: true },
  render: (args) => (
    <OverlayStage>
      <OverlaySlot>
        <DiffConfigRow {...args} />
      </OverlaySlot>
    </OverlayStage>
  ),
};

export const CustomFromProjectTooltip: Story = {
  parameters: openOverlayParameters,
  args: {
    tooltipOpen: true,
    source: DiffConfigSource.Project,
    diffConfig: { __typename: "DiffConfig", preset: null },
  },
  render: (args) => (
    <OverlayStage>
      <OverlaySlot>
        <DiffConfigRow {...args} />
      </OverlaySlot>
    </OverlayStage>
  ),
};
