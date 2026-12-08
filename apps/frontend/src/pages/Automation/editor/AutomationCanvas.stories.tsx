import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { AutomationCanvas } from "./AutomationCanvas";
import {
  createEmptyGraph,
  getGraphProblems,
  TRIGGER_ID,
  type EditorGraph,
  type EditorStep,
} from "./graph";

const channelNames = { teams: "Design reviews", discord: "releases" };

const slack: EditorStep = {
  id: "slack",
  type: "action",
  action: {
    type: "sendSlackMessage",
    payload: { name: "#frontend", slackId: "" },
  },
};

const teams: EditorStep = {
  id: "teams",
  type: "action",
  action: { type: "sendMsTeamsMessage", payload: { webhookId: "teams" } },
};

const discord: EditorStep = {
  id: "discord",
  type: "action",
  action: { type: "sendDiscordMessage", payload: { webhookId: "discord" } },
};

const linear: EditorGraph = {
  version: 1,
  trigger: {
    events: ["build.completed"],
    when: {
      match: "all",
      conditions: [{ type: "build-conclusion", value: "changes-detected" }],
    },
  },
  steps: [slack, teams],
};

const branched: EditorGraph = {
  version: 1,
  trigger: {
    events: ["build.completed", "build.reviewed"],
    when: { match: "all", conditions: [] },
  },
  steps: [
    slack,
    {
      id: "branch",
      type: "branch",
      paths: [
        {
          id: "release",
          name: "Release branches",
          when: {
            match: "any",
            conditions: [
              { glob: { type: "build-branch", value: "release/*" } },
              { type: "build-branch", value: "main" },
            ],
          },
          steps: [teams],
        },
      ],
      otherwise: { id: "otherwise", steps: [discord] },
    },
  ],
};

function noop() {}

function StatefulCanvas(props: {
  graph: EditorGraph;
  initialSelectedId?: string | null;
  readOnly?: boolean;
}) {
  const { graph, initialSelectedId = null, readOnly } = props;
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  return (
    <div className="bg-subtle border">
      <AutomationCanvas
        graph={graph}
        selectedId={selectedId}
        problems={
          getGraphProblems(graph, {
            webhookIds: new Set(Object.keys(channelNames)),
          }).nodes
        }
        channelNames={channelNames}
        readOnly={readOnly}
        onSelect={setSelectedId}
        onInsert={noop}
        onDuplicate={noop}
        onRemove={noop}
        onAddPath={noop}
      />
    </div>
  );
}

const meta = {
  title: "Pages/Automation/AutomationCanvas",
  component: StatefulCanvas,
  args: { graph: linear },
} satisfies Meta<typeof StatefulCanvas>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NewRule: Story = {
  args: { graph: createEmptyGraph(), initialSelectedId: TRIGGER_ID },
};

export const Linear: Story = {};

export const Selected: Story = {
  args: { initialSelectedId: "teams" },
};

export const Branched: Story = {
  args: { graph: branched, initialSelectedId: "release" },
};

export const NestedBranches: Story = {
  args: {
    graph: {
      ...branched,
      steps: [
        {
          id: "outer",
          type: "branch",
          paths: [
            {
              id: "changes",
              name: "Changes detected",
              when: {
                match: "all",
                conditions: [
                  { type: "build-conclusion", value: "changes-detected" },
                ],
              },
              steps: branched.steps,
            },
            {
              id: "no-changes",
              name: "No changes",
              when: {
                match: "all",
                conditions: [{ type: "build-conclusion", value: "no-changes" }],
              },
              steps: [],
            },
          ],
          otherwise: { id: "outer-otherwise", steps: [] },
        },
      ],
    },
  },
};

export const Conditions: Story = {
  args: {
    graph: {
      version: 1,
      trigger: {
        events: ["build.completed"],
        when: {
          match: "any",
          conditions: [
            { type: "build-type", value: "check" },
            { not: { type: "build-mode", value: "monitoring" } },
            { type: "build-name", value: "storybook" },
            { not: { glob: { type: "build-branch", value: "renovate/*" } } },
          ],
        },
      },
      steps: [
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
                  { type: "build-conclusion", value: "changes-detected" },
                  { type: "build-name", value: "" },
                ],
              },
              steps: [teams],
            },
            {
              id: "main",
              name: "Main",
              when: {
                match: "all",
                conditions: [{ type: "build-branch", value: "main" }],
              },
              steps: [slack],
            },
          ],
          otherwise: { id: "otherwise", steps: [discord] },
        },
      ],
    },
  },
};

export const Problems: Story = {
  args: {
    graph: {
      version: 1,
      trigger: { events: [], when: { match: "all", conditions: [] } },
      steps: [
        {
          id: "incomplete",
          type: "action",
          action: { type: "sendDiscordMessage", payload: { webhookId: "" } },
        },
        {
          id: "branch",
          type: "branch",
          paths: [
            {
              id: "unfinished",
              name: "Unfinished path",
              when: {
                match: "all",
                conditions: [{ type: "build-conclusion", value: null }],
              },
              steps: [],
            },
          ],
          otherwise: { id: "otherwise", steps: [] },
        },
      ],
    },
  },
};

export const LongNames: Story = {
  args: {
    graph: {
      ...branched,
      steps: [
        {
          id: "slack",
          type: "action",
          action: {
            type: "sendSlackMessage",
            payload: {
              name: "#design-system-visual-regressions-and-reviews",
              slackId: "",
            },
          },
        },
        {
          id: "branch",
          type: "branch",
          paths: [
            {
              id: "long",
              name: "Pull requests targeting a release branch from a fork",
              when: { match: "all", conditions: [] },
              steps: [discord],
            },
          ],
          otherwise: { id: "otherwise", steps: [] },
        },
      ],
    },
  },
};

export const ReadOnly: Story = {
  args: { graph: branched, readOnly: true },
};
