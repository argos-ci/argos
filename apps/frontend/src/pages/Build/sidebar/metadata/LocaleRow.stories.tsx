import type { Meta, StoryObj } from "@storybook/react-vite";

import { ChipContext } from "@/ui/Chip";

import { CHIP_DEFAULTS } from "../MetadataSection";
import { LocaleRow } from "./LocaleRow";

const meta = {
  title: "Pages/Build/LocaleRow",
  component: LocaleRow,
  decorators: [
    (Story) => (
      <ChipContext value={CHIP_DEFAULTS}>
        <div className="w-72 p-4">
          <Story />
        </div>
      </ChipContext>
    ),
  ],
  args: { locale: "de" },
} satisfies Meta<typeof LocaleRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Language: Story = {};

export const Region: Story = { args: { locale: "fr-CH" } };

export const UnknownTag: Story = { args: { locale: "x-pirate" } };
