import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { AutomationRunStatus } from "@/gql/graphql";

import { AutomationEditor } from "./AutomationEditor";
import { createEmptyGraph, type EditorGraph } from "./graph";
import type { EditorRun } from "./run-view";
import { createStoryTargets } from "./story-targets";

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

const runs: EditorRun[] = [
  {
    id: "run-2",
    createdAt: "2026-12-08T10:00:00.000Z",
    event: "build.completed",
    status: AutomationRunStatus.Failed,
    visitedNodeIds: ["slack", "branch", "release", "discord"],
    wait: null,
    build: { number: 482, branch: "release/2.4" },
    actionRuns: [],
  },
  {
    id: "run-1",
    createdAt: "2026-12-08T09:00:00.000Z",
    event: "build.completed",
    status: AutomationRunStatus.Success,
    visitedNodeIds: ["slack", "branch", "otherwise"],
    wait: null,
    build: { number: 481, branch: "main" },
    actionRuns: [],
  },
];

async function noop() {}

const meta = {
  title: "Pages/Automation/AutomationEditor",
  component: AutomationEditor,
  args: {
    projectBuildNames: ["default", "storybook"],
    targets: createStoryTargets(),
    defaultValues: { name: "Notify visual changes", graph },
    readOnly: false,
    submitLabel: "Save changes",
    cancelHref: "/acme/web/automations",
    onSubmit: noop,
    onTestAction: noop,
    runs: { list: runs, shownId: null, onShow: noop },
  },
  // Picking a run in the toolbar shows it, as on the page.
  render: function Render(args) {
    const [shownId, setShownId] = useState(args.runs?.shownId ?? null);
    if (!args.runs) {
      return <AutomationEditor {...args} />;
    }
    return (
      <AutomationEditor
        {...args}
        runs={{ ...args.runs, shownId, onShow: setShownId }}
      />
    );
  },
} satisfies Meta<typeof AutomationEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NewRule: Story = {
  args: {
    defaultValues: { name: "", graph: createEmptyGraph() },
    submitLabel: "Create rule",
    runs: { list: [], shownId: null, onShow: noop },
  },
};

export const Branched: Story = {};

export const ReadOnly: Story = {
  args: { readOnly: true },
};
