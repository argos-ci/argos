import { DIFF_PRESET_CONFIGS } from "@argos/schemas/diff";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import { DiffAntialiasing, DiffPreset } from "@/gql/graphql";

import {
  DiffSensitivityForm,
  type DiffSensitivityInputs,
} from "./DiffSensitivity";

const standard: DiffSensitivityInputs = {
  preset: DiffPreset.Standard,
  custom: false,
  detectors: DIFF_PRESET_CONFIGS.standard.detectors.map((detector) => ({
    colorThreshold: String(detector.colorThreshold),
    minDiffArea: detector.minDiffArea,
  })),
  antialiasing: DiffAntialiasing.Classic,
};

const meta = {
  title: "Containers/Project/DiffSensitivityForm",
  component: DiffSensitivityForm,
  args: {
    defaultValues: standard,
    onSubmit: fn(async () => {}),
  },
  decorators: [
    (Story) => (
      <div className="max-w-3xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DiffSensitivityForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Standard: Story = {};

export const Custom: Story = {
  args: {
    defaultValues: {
      preset: DiffPreset.Standard,
      custom: true,
      detectors: [
        { colorThreshold: "0.1", minDiffArea: "3px" },
        { colorThreshold: "0.0225", minDiffArea: "1%" },
      ],
      antialiasing: DiffAntialiasing.Subpixel,
    },
  },
};

export const Changed: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Tolerant" }));
    await expect(
      canvas.getByText(/Only new builds use the new settings/),
    ).toBeVisible();
  },
};
