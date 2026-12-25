import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  openOverlayParameters,
  OverlaySlot,
  OverlayStage,
} from "@/ui/storyOverlay";

import { CommitInfoTooltip, type CommitInfoCommit } from "./CommitInfo";

const commit = {
  __typename: "Commit",
  sha: "325dca4c3c4fd4d1aedaecf536ad1a0a09610706",
  title: "fix(api): accept empty files in deployments",
  authorName: "Jane Doe",
  authorAvatar: {
    __typename: "AccountAvatar",
    url: null,
    color: "#4527a0",
    initial: "J",
  },
  mergedPullRequest: null,
} satisfies CommitInfoCommit;

const url = `https://github.com/acme/sparkle/commit/${commit.sha}`;

// An element, not a component: the tooltip anchors to it through its ref.
const trigger = (
  <a href={url} className="font-mono text-sm">
    {commit.sha.slice(0, 7)}
  </a>
);

const meta = {
  title: "Containers/CommitInfoTooltip",
  component: CommitInfoTooltip,
  parameters: openOverlayParameters,
  args: { commit, url, open: true, children: trigger },
  render: (args) => (
    <OverlayStage>
      <OverlaySlot>
        <CommitInfoTooltip {...args} />
      </OverlaySlot>
    </OverlayStage>
  ),
} satisfies Meta<typeof CommitInfoTooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TitleAndAuthor: Story = {};

export const WithoutAuthor: Story = {
  args: { commit: { ...commit, authorName: null, authorAvatar: null } },
};

export const LongTitle: Story = {
  args: {
    commit: {
      ...commit,
      title:
        "Rework the checkout flow so the summary, the shipping options and the payment step share one layout on every breakpoint",
    },
  },
};

export const MergeCommit: Story = {
  args: {
    commit: {
      ...commit,
      title: "Merge pull request #12 from acme/fix/empty-files",
      mergedPullRequest: {
        __typename: "GithubPullRequest",
        id: "1",
        title: "fix(api): accept empty files in deployments",
      },
    },
  },
};

export const WithoutRepository: Story = {
  args: { url: null },
};

// Argos has not recorded the commit: hovering the SHA opens nothing.
export const NotRecorded: Story = {
  args: { commit: null },
};
