import type { Meta, StoryObj } from "@storybook/react-vite";

import { AutomationEditor } from "./AutomationEditor";
import { createEmptyGraph, type EditorGraph } from "./graph";
import { createStoryChannels } from "./story-channels";

const graph: EditorGraph = {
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
        payload: { name: "visual-changes", slackId: "" },
      },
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
              id: "discord",
              type: "action",
              action: {
                type: "sendDiscordMessage",
                payload: { webhookId: "discord" },
              },
            },
          ],
        },
      ],
      otherwise: { id: "otherwise", steps: [] },
    },
  ],
};

async function noop() {}

const meta = {
  title: "Pages/Automation/AutomationEditor",
  component: AutomationEditor,
  args: {
    projectBuildNames: ["default", "storybook"],
    channels: createStoryChannels(),
    defaultValues: { name: "Notify visual changes", graph },
    readOnly: false,
    submitLabel: "Save changes",
    cancelHref: "/acme/web/automations",
    onSubmit: noop,
    onTestAction: noop,
  },
} satisfies Meta<typeof AutomationEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NewRule: Story = {
  args: {
    defaultValues: { name: "", graph: createEmptyGraph() },
    submitLabel: "Create rule",
  },
};

export const Branched: Story = {};

export const ReadOnly: Story = {
  args: { readOnly: true },
};
