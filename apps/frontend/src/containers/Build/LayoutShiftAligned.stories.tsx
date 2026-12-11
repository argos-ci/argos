import type { Meta, StoryObj } from "@storybook/react-vite";

import { AlignedBlank } from "./LayoutShiftAligned";

const meta = {
  title: "Containers/LayoutShiftAligned",
  component: AlignedBlank,
  decorators: [
    (Story) => (
      <div className="relative h-80 w-96 border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AlignedBlank>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Rows the changes added, left blank in the baseline. */
export const Added: Story = {
  args: {
    rows: 304,
    change: "added",
    style: { left: 0, top: 40, width: 384, height: 120 },
  },
};

/** Rows the changes removed, left blank in the changes. */
export const Removed: Story = {
  args: {
    rows: 120,
    change: "removed",
    style: { left: 0, top: 40, width: 384, height: 120 },
  },
};

/** Too thin on screen for its label, which a screen reader still gets. */
export const Thin: Story = {
  args: {
    rows: 12,
    change: "added",
    style: { left: 0, top: 40, width: 384, height: 12 },
  },
};

export const Several: Story = {
  args: Added.args,
  render: () => (
    <>
      <AlignedBlank
        rows={30}
        change="added"
        style={{ left: 0, top: 24, width: 384, height: 30 }}
      />
      <AlignedBlank
        rows={8}
        change="added"
        style={{ left: 0, top: 120, width: 384, height: 8 }}
      />
      <AlignedBlank
        rows={160}
        change="added"
        style={{ left: 0, top: 200, width: 384, height: 96 }}
      />
    </>
  ),
};
