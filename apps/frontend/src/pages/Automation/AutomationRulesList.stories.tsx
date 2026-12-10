import type { Meta, StoryObj } from "@storybook/react-vite";

import { AutomationActionRunStatus, AutomationRunStatus } from "@/gql/graphql";

import { LastRunDetails } from "./AutomationRulesList";

/** The popover of the last run, as the list opens it. */
function LastRunPopover(props: Parameters<typeof LastRunDetails>[0]) {
  return (
    <div className="bg-app w-fit rounded-lg border shadow-md">
      <LastRunDetails {...props} />
    </div>
  );
}

const run = {
  __typename: "AutomationRun" as const,
  id: "run",
  createdAt: "2026-12-08T10:00:00.000Z",
  status: AutomationRunStatus.Failed,
  actionRuns: [
    {
      __typename: "AutomationActionRun" as const,
      id: "slack",
      createdAt: "2026-12-08T10:00:00.000Z",
      actionName: "sendSlackMessage",
      status: AutomationActionRunStatus.Success,
      completedAt: "2026-12-08T10:00:02.000Z",
    },
    {
      __typename: "AutomationActionRun" as const,
      id: "discord",
      createdAt: "2026-12-08T10:00:00.000Z",
      actionName: "sendDiscordMessage",
      status: AutomationActionRunStatus.Error,
      completedAt: "2026-12-08T10:00:03.000Z",
    },
  ],
};

const meta = {
  title: "Pages/Automation/LastRunDetails",
  component: LastRunPopover,
  args: { run },
} satisfies Meta<typeof LastRunPopover>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Actions: Story = {};

/** A scheduled run with nothing to send. */
export const Skipped: Story = {
  args: {
    run: { ...run, status: AutomationRunStatus.Skipped, actionRuns: [] },
  },
};

export const Waiting: Story = {
  args: {
    run: { ...run, status: AutomationRunStatus.Waiting, actionRuns: [] },
  },
};

export const Cancelled: Story = {
  args: {
    run: { ...run, status: AutomationRunStatus.Cancelled, actionRuns: [] },
  },
};

/** The run took a path without an action. */
export const NoAction: Story = {
  args: {
    run: { ...run, status: AutomationRunStatus.Success, actionRuns: [] },
  },
};
