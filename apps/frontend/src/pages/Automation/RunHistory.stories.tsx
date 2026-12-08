import type { Meta, StoryObj } from "@storybook/react-vite";

import { AutomationActionRunStatus, AutomationRunStatus } from "@/gql/graphql";

import { RunHistory } from "./RunHistory";

const meta = {
  title: "Pages/Automation/RunHistory",
  component: RunHistory,
  args: {
    onShow: () => {},
    runs: [
      {
        id: "3",
        createdAt: "2026-12-08T10:00:00.000Z",
        event: "build.completed",
        status: AutomationRunStatus.Failed,
        visitedNodeIds: ["slack", "branch", "release", "discord"],
        build: { number: 482, branch: "release/2.4" },
        actionRuns: [
          {
            id: "slack",
            actionName: "sendSlackMessage",
            status: AutomationActionRunStatus.Success,
            failureReason: null,
          },
          {
            id: "discord",
            actionName: "sendDiscordMessage",
            status: AutomationActionRunStatus.Failed,
            failureReason:
              "Discord answered 404: Unknown Webhook. Reconnect the channel in your integrations.",
          },
        ],
      },
      {
        id: "2",
        createdAt: "2026-12-08T09:00:00.000Z",
        event: "build.reviewed",
        status: AutomationRunStatus.Running,
        visitedNodeIds: ["slack"],
        build: { number: 481, branch: "main" },
        actionRuns: [
          {
            id: "slack-2",
            actionName: "sendSlackMessage",
            status: AutomationActionRunStatus.Pending,
            failureReason: null,
          },
        ],
      },
      {
        id: "1",
        createdAt: "2026-12-08T08:00:00.000Z",
        event: "build.completed",
        status: AutomationRunStatus.Success,
        visitedNodeIds: ["branch", "otherwise"],
        build: { number: 480, branch: "main" },
        actionRuns: [],
      },
      {
        id: "0",
        createdAt: "2026-12-01T08:00:00.000Z",
        event: "build.completed",
        status: AutomationRunStatus.Success,
        // From before runs recorded their route: nothing to show.
        visitedNodeIds: null,
        build: { number: 470, branch: "main" },
        actionRuns: [
          {
            id: "teams",
            actionName: "sendMsTeamsMessage",
            status: AutomationActionRunStatus.Success,
            failureReason: null,
          },
        ],
      },
    ],
  },
} satisfies Meta<typeof RunHistory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Runs: Story = {};

export const Empty: Story = {
  args: { runs: [] },
};
