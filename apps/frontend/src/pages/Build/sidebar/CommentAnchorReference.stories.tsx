import type { Meta, StoryObj } from "@storybook/react-vite";

import { CommentReferenceHeader } from "@/containers/Comment/CommentReferenceHeader";

import { CommentAnchorReference } from "./CommentScreenshotReference";

const meta = {
  title: "Build/CommentAnchorReference",
  component: CommentAnchorReference,
  decorators: [
    (Story) => (
      <div className="w-80 p-4">
        <div className="border-thin bg-app rounded-md">
          <CommentReferenceHeader onNavigate={() => {}}>
            <Story />
          </CommentReferenceHeader>
        </div>
      </div>
    ),
  ],
  args: {
    anchor: { __typename: "CommentPointAnchor", x: 0.5, y: 0.5 },
  },
} satisfies Meta<typeof CommentAnchorReference>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Point: Story = {};

export const Area: Story = {
  args: {
    anchor: {
      __typename: "CommentAreaAnchor",
      x: 0.1,
      y: 0.1,
      width: 0.4,
      height: 0.2,
    },
  },
};

export const Lines: Story = {
  args: {
    anchor: { __typename: "CommentLinesAnchor", from: 12, to: 18 },
  },
};
