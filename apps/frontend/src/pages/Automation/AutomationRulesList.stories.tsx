import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";

import { AutomationActionRunStatus, AutomationRunStatus } from "@/gql/graphql";
import { openOverlayParameters } from "@/ui/storyOverlay";

import type { AutomationRule } from ".";
import { AutomationRulesList } from "./AutomationRulesList";

const lastRun = {
  __typename: "AutomationRun" as const,
  id: "run",
  createdAt: "2026-12-08T10:00:00.000Z",
  status: AutomationRunStatus.Success,
  actionRuns: [
    {
      __typename: "AutomationActionRun" as const,
      id: "slack",
      createdAt: "2026-12-08T10:00:00.000Z",
      actionName: "sendSlackMessage",
      status: AutomationActionRunStatus.Success,
      completedAt: "2026-12-08T10:00:02.000Z",
    },
  ],
};

const noConditions = { match: "all", conditions: [] };

function createRule(
  rule: Pick<AutomationRule, "id" | "name" | "graph"> & Partial<AutomationRule>,
): AutomationRule {
  return {
    __typename: "AutomationRule",
    active: true,
    on: rule.graph.trigger.events,
    lastAutomationRun: null,
    ...rule,
  };
}

const rules: AutomationRule[] = [
  createRule({
    id: "slack",
    name: "Post in Slack when a build needs review",
    lastAutomationRun: lastRun,
    graph: {
      version: 1,
      trigger: {
        events: ["build.completed"],
        when: {
          match: "all",
          conditions: [{ type: "build-conclusion", value: "changes-detected" }],
        },
      },
      steps: [
        {
          id: "slack",
          type: "action",
          action: {
            type: "sendSlackMessage",
            payload: { name: "frontend", slackId: "" },
          },
        },
      ],
    },
  }),
  createRule({
    id: "summary",
    name: "Weekly activity summary by email",
    active: false,
    graph: {
      version: 1,
      trigger: {
        events: ["schedule"],
        when: noConditions,
        schedule: {
          frequency: "weekdays",
          day: "monday",
          time: "09:30",
          timeZone: "Europe/Paris",
        },
      },
      steps: [
        {
          id: "email",
          type: "action",
          action: {
            type: "sendEmail",
            payload: {
              userIds: ["ada", "grace"],
              emails: ["design@agency.dev"],
              note: "",
            },
          },
        },
      ],
    },
  }),
  createRule({
    id: "reminder",
    name: "Ask the design team for a review when a release branch has visual changes",
    lastAutomationRun: {
      ...lastRun,
      status: AutomationRunStatus.Waiting,
      actionRuns: [],
    },
    graph: {
      version: 1,
      trigger: {
        events: ["build.completed", "build.reviewed"],
        when: noConditions,
      },
      steps: [
        {
          id: "review",
          type: "action",
          action: { type: "requestReview", payload: { userIds: ["ada"] } },
        },
        {
          id: "branch",
          type: "branch",
          paths: [
            {
              id: "release",
              name: "Release branches",
              when: {
                match: "all",
                conditions: [
                  { glob: { type: "build-branch", value: "release/*" } },
                ],
              },
              steps: [
                {
                  id: "teams",
                  type: "action",
                  action: {
                    type: "sendMsTeamsMessage",
                    payload: { webhookId: "teams" },
                  },
                },
                {
                  id: "webhook",
                  type: "action",
                  action: { type: "callWebhook", payload: { webhookId: "ci" } },
                },
              ],
            },
          ],
          otherwise: {
            id: "otherwise",
            steps: [
              {
                id: "discord",
                type: "action",
                action: {
                  type: "sendDiscordMessage",
                  payload: { webhookId: "gone" },
                },
              },
            ],
          },
        },
      ],
    },
  }),
  createRule({
    id: "regressed",
    name: "Alert when a visual test regresses",
    graph: {
      version: 1,
      trigger: { events: ["test.regressed"], when: noConditions },
      steps: [],
    },
  }),
];

async function noop() {}

const meta = {
  title: "Pages/Automation/AutomationRulesList",
  component: AutomationRulesList,
  args: {
    automationRules: rules,
    params: { accountSlug: "acme", projectName: "web" },
    channelNames: { teams: "Design reviews", discord: "releases" },
    onDelete: noop,
    onSetActive: noop,
  },
  // The list fills a box the page sizes, as wide as a page.
  decorators: [
    (Story) => (
      <div className="relative h-80 w-[min(64rem,calc(100vw-2rem))]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AutomationRulesList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Active and paused rules, each with its trigger and where it sends. */
export const Rules: Story = {};

/** A paused rule's menu resumes it. */
export const PausedRuleMenu: Story = {
  args: { automationRules: rules.filter((rule) => !rule.active) },
  parameters: openOverlayParameters,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", {
        name: "Options for Weekly activity summary by email",
      }),
    );
    await screen.findByRole("listbox");
  },
};
