import type { Meta, StoryObj } from "@storybook/react-vite";

import { BottomSheet } from "./BottomSheet";
import { openOverlayParameters } from "./storyOverlay";

const meta = {
  title: "UI/BottomSheet",
  component: BottomSheet,
} satisfies Meta<typeof BottomSheet>;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};

/** As tall as its content, the default. */
export const Open: Story = {
  parameters: openOverlayParameters,
  args: {
    open: true,
    onOpenChange: noop,
    "aria-label": "Review",
    children: (
      <div className="flex flex-col gap-2 px-4 pb-4">
        <h2 className="text-base font-semibold">Submit your review</h2>
        <p className="text-low text-sm">
          The sheet is as tall as what it holds, up to most of the screen.
        </p>
      </div>
    ),
  },
};

/** A fixed height with a list scrolling inside it. */
export const OpenScrollable: Story = {
  parameters: openOverlayParameters,
  args: {
    open: true,
    onOpenChange: noop,
    "aria-label": "Snapshots",
    className: "h-[88dvh]",
    children: (
      <ul className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {Array.from({ length: 40 }, (_, index) => (
          <li key={index} className="border-b-thin py-3 text-sm">
            Snapshot {index + 1}
          </li>
        ))}
      </ul>
    ),
  },
};
