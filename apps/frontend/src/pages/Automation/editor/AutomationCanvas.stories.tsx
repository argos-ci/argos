import { useState } from "react";
import { invariant } from "@argos/util/invariant";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";

import { AutomationActionRunStatus, AutomationRunStatus } from "@/gql/graphql";
import { openOverlayParameters } from "@/ui/storyOverlay";

import { getTargetNames } from "../ActionFields";
import { AutomationCanvas } from "./AutomationCanvas";
import {
  createEmptyGraph,
  getGraphProblems,
  TRIGGER_ID,
  type EditorGraph,
  type EditorStep,
} from "./graph";
import { getRunView, type EditorRun } from "./run-view";
import { createStoryTargets } from "./story-targets";

const targetNames = getTargetNames(createStoryTargets());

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
  run?: EditorRun;
}) {
  const { graph, initialSelectedId = null, run } = props;
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  return (
    <div className="bg-subtle border">
      <AutomationCanvas
        graph={graph}
        selectedId={selectedId}
        problems={getGraphProblems(graph, targetNames).nodes}
        targetNames={targetNames}
        run={run ? getRunView(graph, run) : null}
        onSelect={setSelectedId}
        onInsert={noop}
        onDuplicate={noop}
        onRemove={noop}
        onAddPath={noop}
        onMove={noop}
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
            { type: "build-mode", value: "ci" },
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

/** Regressions routed by test, the checkout ones to their own channel. */
export const TestRegressed: Story = {
  args: {
    graph: {
      version: 1,
      trigger: {
        events: ["test.regressed"],
        when: {
          match: "all",
          conditions: [{ glob: { type: "build-branch", value: "main" } }],
        },
      },
      steps: [
        {
          id: "branch",
          type: "branch",
          paths: [
            {
              id: "checkout",
              name: "Checkout tests",
              when: {
                match: "all",
                conditions: [{ type: "test-name", value: "checkout/*" }],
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

/** Every regression, posted as it happens. */
export const EveryRegression: Story = {
  args: {
    graph: {
      version: 1,
      trigger: {
        events: ["test.regressed"],
        when: { match: "all", conditions: [] },
      },
      steps: [slack],
    },
  },
};

export const Schedule: Story = {
  args: {
    graph: {
      version: 1,
      trigger: {
        events: ["schedule"],
        when: { match: "all", conditions: [] },
        schedule: {
          frequency: "weekdays",
          day: "monday",
          time: "09:30",
          timeZone: "America/New_York",
        },
      },
      steps: [slack, discord],
    },
  },
};

/** The steps a schedule can't run are in the menu, disabled, with why. */
export const AddStepOnSchedule: Story = {
  args: Schedule.args,
  parameters: openOverlayParameters,
  play: async ({ userEvent }) => {
    const buttons = await screen.findAllByRole("button", {
      name: "Add a step",
    });
    const last = buttons.at(-1);
    invariant(last, "The canvas has a button adding a step");
    await userEvent.click(last);
    await screen.findByRole("listbox", { name: "Add a step" });
  },
};

/** A scheduled run with no activity in its period: it sent nothing. */
export const SkippedRun: Story = {
  args: {
    ...Schedule.args,
    run: {
      id: "run",
      createdAt: "2026-12-08T14:30:00.000Z",
      event: "schedule",
      status: AutomationRunStatus.Skipped,
      visitedNodeIds: [],
      wait: null,
      build: null,
      actionRuns: [],
    },
  },
};

export const ReviewConditions: Story = {
  args: {
    graph: {
      version: 1,
      trigger: {
        events: ["build.reviewed"],
        when: {
          match: "all",
          conditions: [
            { not: { type: "review-by", value: "argos" } },
            { type: "build-merge-queue", value: false },
          ],
        },
      },
      steps: [
        {
          id: "branch",
          type: "branch",
          paths: [
            {
              id: "big-rejection",
              name: "Big rejection",
              when: {
                match: "all",
                conditions: [
                  { type: "review-state", value: "rejected" },
                  {
                    type: "build-screenshot-count",
                    status: "changed",
                    operator: "gt",
                    value: 50,
                  },
                ],
              },
              steps: [
                slack,
                {
                  id: "request-review",
                  type: "action",
                  action: {
                    type: "requestReview",
                    payload: { userIds: ["ada", "grace", "alan"] },
                  },
                },
                {
                  id: "send-email",
                  type: "action",
                  action: {
                    type: "sendEmail",
                    payload: {
                      userIds: ["grace"],
                      emails: ["design@agency.dev"],
                      note: "",
                    },
                  },
                },
              ],
            },
          ],
          otherwise: {
            id: "otherwise",
            steps: [
              discord,
              {
                id: "call-webhook",
                type: "action",
                action: { type: "callWebhook", payload: { webhookId: "ci" } },
              },
            ],
          },
        },
      ],
    },
  },
};

/**
 * Asks for a review, then follows up when nobody reviews within a day: a
 * Slack post, and two hours later a review asked of someone else.
 */
export const ReviewReminder: Story = {
  args: {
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
          id: "request-review",
          type: "action",
          action: {
            type: "requestReview",
            payload: { userIds: ["ada", "grace"] },
          },
        },
        {
          id: "wait",
          type: "waitForReview",
          timeoutMinutes: 24 * 60,
          approved: { id: "approved", steps: [] },
          rejected: { id: "rejected", steps: [] },
          timedOut: {
            id: "timed-out",
            steps: [
              slack,
              { id: "delay", type: "delay", minutes: 120 },
              {
                id: "escalate",
                type: "action",
                action: {
                  type: "requestReview",
                  payload: { userIds: ["alan"] },
                },
              },
            ],
          },
        },
      ],
    },
    initialSelectedId: "wait",
  },
};

/** A wait for review on a trigger it can't run on, and a delay too long. */
export const WaitProblems: Story = {
  args: {
    graph: {
      version: 1,
      trigger: {
        events: ["build.reviewed"],
        when: { match: "all", conditions: [] },
      },
      steps: [
        { id: "delay", type: "delay", minutes: 45 * 24 * 60 },
        {
          id: "wait",
          type: "waitForReview",
          timeoutMinutes: 60,
          approved: { id: "approved", steps: [slack] },
          rejected: { id: "rejected", steps: [] },
          timedOut: { id: "timed-out", steps: [] },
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
          id: "former-member",
          type: "action",
          action: { type: "requestReview", payload: { userIds: ["linus"] } },
        },
        {
          id: "deleted-webhook",
          type: "action",
          action: { type: "callWebhook", payload: { webhookId: "gone" } },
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

export const Run: Story = {
  args: {
    graph: branched,
    run: {
      id: "run",
      createdAt: "2026-12-08T10:00:00.000Z",
      event: "build.completed",
      status: AutomationRunStatus.Failed,
      visitedNodeIds: ["slack", "branch", "release", "teams"],
      wait: null,
      build: { number: 482, branch: "release/2.4" },
      actionRuns: [
        {
          id: "slack-run",
          stepId: "slack",
          status: AutomationActionRunStatus.Success,
          failureReason: null,
          completedAt: "2026-12-08T10:00:02.000Z",
        },
        {
          id: "teams-run",
          stepId: "teams",
          status: AutomationActionRunStatus.Failed,
          failureReason: "The webhook answered 404.",
          completedAt: "2026-12-08T10:00:03.000Z",
        },
      ],
    },
  },
};

/** A run waiting for its build's review, a day at most. */
export const WaitingForReviewRun: Story = {
  args: {
    ...ReviewReminder.args,
    run: {
      id: "run",
      createdAt: "2026-12-08T10:00:00.000Z",
      event: "build.completed",
      status: AutomationRunStatus.Waiting,
      visitedNodeIds: ["request-review", "wait"],
      wait: {
        stepId: "wait",
        state: "waiting",
        until: "2026-12-09T10:00:00.000Z",
      },
      build: { number: 482, branch: "fix-header" },
      actionRuns: [
        {
          id: "request-review-run",
          stepId: "request-review",
          status: AutomationActionRunStatus.Success,
          failureReason: null,
          completedAt: "2026-12-08T10:00:02.000Z",
        },
      ],
    },
  },
};

/** A run waiting at the delay after a review timed out. */
export const WaitingRun: Story = {
  args: {
    ...ReviewReminder.args,
    run: {
      id: "run",
      createdAt: "2026-12-08T10:00:00.000Z",
      event: "build.completed",
      status: AutomationRunStatus.Waiting,
      visitedNodeIds: ["request-review", "wait", "timed-out", "slack", "delay"],
      wait: {
        stepId: "delay",
        state: "waiting",
        until: "2026-12-09T12:00:00.000Z",
      },
      build: { number: 482, branch: "fix-header" },
      actionRuns: [
        {
          id: "request-review-run",
          stepId: "request-review",
          status: AutomationActionRunStatus.Success,
          failureReason: null,
          completedAt: "2026-12-08T10:00:02.000Z",
        },
        {
          id: "slack-run",
          stepId: "slack",
          status: AutomationActionRunStatus.Success,
          failureReason: null,
          completedAt: "2026-12-09T10:00:02.000Z",
        },
      ],
    },
  },
};

/** A step's "⋯" opens its menu, with the moves its path allows. */
export const StepMenu: Story = {
  args: { graph: branched },
  parameters: openOverlayParameters,
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Options for Action: Post in Slack",
      }),
    );
    await screen.findByRole("listbox", { name: "Node actions" });
  },
};

/** A path moves left or right, Otherwise staying last. */
export const PathMenu: Story = {
  args: {
    graph: {
      ...branched,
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
                match: "all",
                conditions: [
                  { glob: { type: "build-branch", value: "release/*" } },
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
              steps: [],
            },
          ],
          otherwise: { id: "otherwise", steps: [discord] },
        },
      ],
    },
  },
  parameters: openOverlayParameters,
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole("button", { name: "Options for Path: Main" }),
    );
    await screen.findByRole("listbox", { name: "Node actions" });
  },
};
