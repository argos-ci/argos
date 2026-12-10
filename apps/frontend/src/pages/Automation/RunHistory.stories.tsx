import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  AutomationActionRunStatus,
  AutomationRunCancelReason,
  AutomationRunStatus,
} from "@/gql/graphql";

import { RunHistory } from "./RunHistory";

const meta = {
  title: "Pages/Automation/RunHistory",
  component: RunHistory,
  args: {
    onShow: () => {},
    runs: [
      {
        id: "6",
        createdAt: "2026-12-08T12:00:00.000Z",
        event: "build.completed",
        status: AutomationRunStatus.Waiting,
        visitedNodeIds: ["request-review", "wait"],
        waitStepId: "wait",
        waitUntil: "2026-12-09T12:00:00.000Z",
        cancelReason: null,
        build: { number: 484, branch: "fix-header" },
        actionRuns: [],
      },
      {
        id: "5",
        createdAt: "2026-12-08T11:30:00.000Z",
        event: "build.completed",
        status: AutomationRunStatus.Cancelled,
        visitedNodeIds: ["wait"],
        waitStepId: "wait",
        waitUntil: null,
        cancelReason: AutomationRunCancelReason.Replaced,
        build: { number: 483, branch: "fix-header" },
        actionRuns: [],
      },
      {
        id: "4",
        createdAt: "2026-12-08T11:00:00.000Z",
        event: "schedule",
        // Nothing happened in the project since the previous run.
        status: AutomationRunStatus.Skipped,
        visitedNodeIds: [],
        waitStepId: null,
        waitUntil: null,
        cancelReason: null,
        build: null,
        actionRuns: [],
      },
      {
        id: "3",
        createdAt: "2026-12-08T10:00:00.000Z",
        event: "build.completed",
        status: AutomationRunStatus.Failed,
        visitedNodeIds: ["slack", "branch", "release", "discord"],
        waitStepId: null,
        waitUntil: null,
        cancelReason: null,
        build: { number: 482, branch: "release/2.4" },
        actionRuns: [
          {
            id: "slack",
            stepId: "slack",
            actionName: "sendSlackMessage",
            status: AutomationActionRunStatus.Success,
            failureReason: null,
            completedAt: "2026-12-08T10:00:02.000Z",
          },
          {
            id: "discord",
            stepId: "discord",
            actionName: "sendDiscordMessage",
            status: AutomationActionRunStatus.Failed,
            completedAt: "2026-12-08T10:00:03.000Z",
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
        waitStepId: null,
        waitUntil: null,
        cancelReason: null,
        build: { number: 481, branch: "main" },
        actionRuns: [
          {
            id: "slack-2",
            stepId: "slack",
            actionName: "sendSlackMessage",
            status: AutomationActionRunStatus.Pending,
            failureReason: null,
            completedAt: null,
          },
        ],
      },
      {
        id: "1",
        createdAt: "2026-12-08T08:00:00.000Z",
        event: "build.completed",
        status: AutomationRunStatus.Success,
        visitedNodeIds: ["branch", "otherwise"],
        waitStepId: null,
        waitUntil: null,
        cancelReason: null,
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
        waitStepId: null,
        waitUntil: null,
        cancelReason: null,
        build: { number: 470, branch: "main" },
        actionRuns: [
          {
            id: "teams",
            stepId: null,
            actionName: "sendMsTeamsMessage",
            status: AutomationActionRunStatus.Success,
            failureReason: null,
            completedAt: "2026-12-01T08:00:02.000Z",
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
