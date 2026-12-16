import type { ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  AutomationActionRunStatus,
  AutomationRunCancelReason,
} from "@/gql/graphql";

import { AutomationTargetsContext } from "../ActionFields";
import type {
  EditorAction,
  EditorBranchStep,
  EditorGraph,
  EditorPath,
  EditorWaitStep,
} from "./graph";
import {
  ActionPanel,
  BranchPanel,
  PathPanel,
  TriggerPanel,
  WaitPanel,
} from "./NodePanel";
import type { StepRunResult } from "./run-view";
import { createStoryTargets } from "./story-targets";

const projectBuildNames = ["default", "storybook"];

const trigger: EditorGraph["trigger"] = {
  events: ["build.completed"],
  when: { match: "all", conditions: [] },
};

const releasePath: EditorPath = {
  id: "release",
  name: "Release branches",
  when: {
    match: "any",
    conditions: [
      { glob: { type: "build-branch", value: "release/*" } },
      { type: "build-conclusion", value: "changes-detected" },
    ],
  },
  steps: [],
};

const branch: EditorBranchStep = {
  id: "branch",
  type: "branch",
  paths: [
    releasePath,
    {
      id: "main",
      name: "",
      when: { match: "all", conditions: [] },
      steps: [],
    },
  ],
  otherwise: { id: "otherwise", steps: [] },
};

const delay: EditorWaitStep = { id: "delay", type: "delay", minutes: 120 };

const reviewWait: EditorWaitStep = {
  id: "wait",
  type: "waitForReview",
  timeoutMinutes: 24 * 60,
  approved: { id: "approved", steps: [] },
  rejected: { id: "rejected", steps: [] },
  timedOut: { id: "timed-out", steps: [] },
};

/** The editor's side panel, as wide as on the page. */
function Aside(props: { children: ReactNode }) {
  return (
    <aside className="w-96 border p-4">
      <div className="flex min-w-0 flex-col gap-5">{props.children}</div>
    </aside>
  );
}

const meta = {
  title: "Pages/Automation/NodePanel",
  component: Aside,
  args: { children: null },
} satisfies Meta<typeof Aside>;

export default meta;
type Story = StoryObj<typeof meta>;

function noop() {}

async function sendTest() {}

function Action(props: {
  action: EditorAction;
  event?: string;
  targets?: ReturnType<typeof createStoryTargets>;
  run?: StepRunResult;
  problems?: string[];
  showErrors?: boolean;
}) {
  const {
    action,
    event = "build.completed",
    targets,
    run,
    problems,
    showErrors = false,
  } = props;
  return (
    <AutomationTargetsContext value={targets ?? createStoryTargets()}>
      <Aside>
        <ActionPanel
          action={action}
          event={event}
          showErrors={showErrors}
          onChange={noop}
          onTest={sendTest}
          onDuplicate={noop}
          onRemove={noop}
          run={run}
          problems={problems}
        />
      </Aside>
    </AutomationTargetsContext>
  );
}

const discordAction: EditorAction = {
  type: "sendDiscordMessage",
  payload: { webhookId: "discord" },
};

export const SlackAction: Story = {
  render: () => (
    <Action
      action={{
        type: "sendSlackMessage",
        payload: { name: "visual-changes", slackId: "" },
      }}
    />
  ),
};

export const SlackNotConnected: Story = {
  render: () => (
    <Action
      action={{ type: "sendSlackMessage", payload: { name: "", slackId: "" } }}
      targets={createStoryTargets({ slackInstallation: null })}
    />
  ),
};

export const RequestReviewAction: Story = {
  render: () => (
    <Action
      action={{ type: "requestReview", payload: { userIds: ["ada", "alan"] } }}
    />
  ),
};

export const RequestReviewFromFormerMember: Story = {
  render: () => (
    <Action
      action={{
        type: "requestReview",
        payload: { userIds: ["grace", "linus"] },
      }}
    />
  ),
};

export const SendEmailAction: Story = {
  render: () => (
    <Action
      action={{
        type: "sendEmail",
        payload: {
          userIds: ["ada", "grace"],
          emails: [],
          note: "Check the header on mobile before merging.",
        },
      }}
    />
  ),
};

export const SendEmailToFormerMember: Story = {
  render: () => (
    <Action
      action={{
        type: "sendEmail",
        payload: { userIds: ["linus"], emails: [], note: "" },
      }}
    />
  ),
};

/** On a schedule, the email is a summary of the project's activity. */
export const SendEmailOnSchedule: Story = {
  render: () => (
    <Action
      action={{
        type: "sendEmail",
        payload: { userIds: ["ada"], emails: [], note: "" },
      }}
      event="schedule"
    />
  ),
};

/** One address of each status, and one the rule doesn't save yet. */
export const SendEmailToOtherAddresses: Story = {
  render: () => (
    <Action
      action={{
        type: "sendEmail",
        payload: {
          userIds: ["ada"],
          emails: [
            "design@agency.dev",
            "client@example.com",
            "former@example.com",
            "new@example.com",
          ],
          note: "",
        },
      }}
    />
  ),
};

/** Outside addresses can't open the builds of a private project. */
export const SendEmailOnPrivateProject: Story = {
  render: () => (
    <Action
      action={{
        type: "sendEmail",
        payload: { userIds: [], emails: ["client@example.com"], note: "" },
      }}
      targets={{ ...createStoryTargets(), isProjectPrivate: true }}
    />
  ),
};

/** A recipe's email step, nobody picked yet. */
export const SendEmailWithoutRecipient: Story = {
  render: () => (
    <Action
      action={{
        type: "sendEmail",
        payload: { userIds: [], emails: [], note: "" },
      }}
      showErrors
    />
  ),
};

export const CallWebhookAction: Story = {
  render: () => (
    <Action action={{ type: "callWebhook", payload: { webhookId: "ci" } }} />
  ),
};

export const CallWebhookNotAdmin: Story = {
  render: () => (
    <Action
      action={{ type: "callWebhook", payload: { webhookId: "ci" } }}
      targets={{ ...createStoryTargets(), webhooks: null }}
    />
  ),
};

export const CallDeletedWebhook: Story = {
  render: () => (
    <Action action={{ type: "callWebhook", payload: { webhookId: "gone" } }} />
  ),
};

export const DiscordAction: Story = {
  render: () => <Action action={discordAction} />,
};

export const DeletedChannel: Story = {
  render: () => (
    <Action
      action={{ type: "sendDiscordMessage", payload: { webhookId: "gone" } }}
    />
  ),
};

export const ActionFailedInRun: Story = {
  render: () => (
    <Action
      action={discordAction}
      run={{
        id: "run",
        stepId: "discord",
        status: AutomationActionRunStatus.Failed,
        failureReason: "The webhook answered 404. Reconnect Discord.",
        completedAt: "2026-12-08T10:00:03.000Z",
      }}
    />
  ),
};

export const ActionSkippedInRun: Story = {
  render: () => <Action action={discordAction} run="skipped" />,
};

/** A scheduled run that had no activity to send. */
export const ActionNotRunWithoutActivity: Story = {
  render: () => <Action action={discordAction} run="noActivity" />,
};

export const ActionAddedAfterRun: Story = {
  render: () => <Action action={discordAction} run="added" />,
};

/** A save failed: the trigger listens to an event the action can't run on. */
export const ActionNotOnTriggerEvent: Story = {
  render: () => (
    <Action
      action={{
        type: "sendEmail",
        payload: { userIds: ["ada"], emails: [], note: "" },
      }}
      event="test.regressed"
      problems={["This action doesn't run on Visual Test Regressed"]}
    />
  ),
};

export const ActionWithoutEvent: Story = {
  render: () => <Action action={discordAction} event="" />,
};

export const Trigger: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={trigger}
        projectBuildNames={projectBuildNames}
        misfitSteps={[]}
        showErrors={false}
        onChange={noop}
      />
    </Aside>
  ),
};

export const ScheduleTrigger: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={{
          events: ["schedule"],
          when: { match: "all", conditions: [] },
          schedule: {
            frequency: "weekly",
            day: "monday",
            time: "09:00",
            timeZone: "Europe/Paris",
          },
        }}
        projectBuildNames={projectBuildNames}
        misfitSteps={[]}
        showErrors={false}
        onChange={noop}
      />
    </Aside>
  ),
};

/** Switched to a schedule: two steps need a build. */
export const ScheduleTriggerWithMisfitSteps: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={{
          events: ["schedule"],
          when: { match: "all", conditions: [] },
          schedule: {
            frequency: "weekly",
            day: "monday",
            time: "09:00",
            timeZone: "Europe/Paris",
          },
        }}
        projectBuildNames={projectBuildNames}
        misfitSteps={[
          {
            step: {
              id: "request-review",
              type: "action",
              action: { type: "requestReview", payload: { userIds: ["ada"] } },
            },
            event: "schedule",
          },
          { step: reviewWait, event: "schedule" },
        ]}
        showErrors={false}
        onChange={noop}
      />
    </Aside>
  ),
};

/** Visual Test Regressed added: an email and a wait for review no longer run. */
export const TriggerWithMisfitSteps: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={{
          events: ["build.completed", "test.regressed"],
          when: { match: "all", conditions: [] },
        }}
        projectBuildNames={projectBuildNames}
        misfitSteps={[
          {
            step: {
              id: "email",
              type: "action",
              action: {
                type: "sendEmail",
                payload: { userIds: ["ada"], emails: [], note: "" },
              },
            },
            event: "test.regressed",
          },
          { step: reviewWait, event: "test.regressed" },
        ]}
        showErrors={false}
        onChange={noop}
      />
    </Aside>
  ),
};

export const TriggerWithConditions: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={{
          events: ["build.completed", "build.reviewed"],
          when: {
            match: "any",
            conditions: [
              { type: "build-type", value: "check" },
              { not: { type: "build-name", value: "storybook" } },
              { type: "build-mode", value: "monitoring" },
            ],
          },
        }}
        projectBuildNames={projectBuildNames}
        misfitSteps={[]}
        showErrors={false}
        onChange={noop}
      />
    </Aside>
  ),
};

export const TriggerWithReviewConditions: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={{
          events: ["build.reviewed"],
          when: {
            match: "all",
            conditions: [
              { type: "review-state", value: "rejected" },
              { not: { type: "review-by", value: "argos" } },
              {
                type: "build-screenshot-count",
                status: "changed",
                operator: "gt",
                value: 50,
              },
              { type: "build-merge-queue", value: false },
            ],
          },
        }}
        projectBuildNames={projectBuildNames}
        misfitSteps={[]}
        showErrors={false}
        onChange={noop}
      />
    </Aside>
  ),
};

/** "Post in #checkout when a checkout test regresses on main." */
export const TriggerWithTestNameCondition: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={{
          events: ["test.regressed"],
          when: {
            match: "all",
            conditions: [
              { type: "test-name", value: "checkout/*" },
              { not: { type: "test-name", value: "checkout/legacy/*" } },
              { glob: { type: "build-branch", value: "main" } },
            ],
          },
        }}
        projectBuildNames={projectBuildNames}
        misfitSteps={[]}
        showErrors={false}
        onChange={noop}
      />
    </Aside>
  ),
};

/** "Post only when a build has changes that aren't flaky." */
export const TriggerWithFlakyChangeConditions: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={{
          events: ["build.completed"],
          when: {
            match: "all",
            conditions: [
              {
                type: "build-screenshot-count",
                status: "not-flaky",
                operator: "gt",
                value: 0,
              },
              {
                type: "build-screenshot-count",
                status: "flaky",
                operator: "lt",
                value: 10,
              },
              {
                type: "build-screenshot-count",
                status: "ignored",
                operator: "lt",
                value: 5,
              },
            ],
          },
        }}
        projectBuildNames={projectBuildNames}
        misfitSteps={[]}
        showErrors={false}
        onChange={noop}
      />
    </Aside>
  ),
};

export const TriggerWithErrors: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={{
          events: [],
          when: {
            match: "all",
            conditions: [
              { type: "build-conclusion", value: null },
              { type: "build-branch", value: "" },
            ],
          },
        }}
        projectBuildNames={projectBuildNames}
        misfitSteps={[]}
        showErrors
        onChange={noop}
      />
    </Aside>
  ),
};

export const Path: Story = {
  render: () => (
    <Aside>
      <PathPanel
        path={releasePath}
        removeBlocker={null}
        projectBuildNames={projectBuildNames}
        events={trigger.events}
        showErrors={false}
        onChange={noop}
        onRemove={noop}
      />
    </Aside>
  ),
};

export const Paths: Story = {
  render: () => (
    <Aside>
      <BranchPanel
        branch={branch}
        onSelect={noop}
        onAddPath={noop}
        onRemove={noop}
      />
    </Aside>
  ),
};

export const Delay: Story = {
  render: () => (
    <Aside>
      <WaitPanel
        onDuplicate={noop}
        step={delay}
        showErrors={false}
        onChange={noop}
        onRemove={noop}
      />
    </Aside>
  ),
};

export const DelayTooLong: Story = {
  render: () => (
    <Aside>
      <WaitPanel
        onDuplicate={noop}
        step={{ ...delay, minutes: 45 * 24 * 60 }}
        showErrors
        onChange={noop}
        onRemove={noop}
      />
    </Aside>
  ),
};

/** The run shown on the canvas waits at this delay. */
export const DelayWaitingRun: Story = {
  render: () => (
    <Aside>
      <WaitPanel
        onDuplicate={noop}
        step={delay}
        showErrors={false}
        onChange={noop}
        onRemove={noop}
        waitRun={{
          event: "build.completed",
          wait: {
            stepId: "delay",
            state: "waiting",
            until: "2026-12-08T12:00:00.000Z",
          },
        }}
      />
    </Aside>
  ),
};

/** The run shown on the canvas was cancelled at this wait. */
export const WaitForReviewCancelledRun: Story = {
  render: () => (
    <Aside>
      <WaitPanel
        onDuplicate={noop}
        step={reviewWait}
        showErrors={false}
        onChange={noop}
        onRemove={noop}
        waitRun={{
          event: "build.completed",
          wait: {
            stepId: "wait",
            state: "cancelled",
            reason: AutomationRunCancelReason.Replaced,
          },
        }}
      />
    </Aside>
  ),
};

/** The run shown waited at this delay when the rule was paused. */
export const DelayCancelledByPause: Story = {
  render: () => (
    <Aside>
      <WaitPanel
        onDuplicate={noop}
        step={delay}
        showErrors={false}
        onChange={noop}
        onRemove={noop}
        waitRun={{
          event: "build.completed",
          wait: {
            stepId: "delay",
            state: "cancelled",
            reason: AutomationRunCancelReason.RuleDeactivated,
          },
        }}
      />
    </Aside>
  ),
};

/** A save failed: the trigger has an event besides Build Completed. */
export const WaitForReviewNotOnTriggerEvent: Story = {
  render: () => (
    <Aside>
      <WaitPanel
        onDuplicate={noop}
        step={reviewWait}
        showErrors
        onChange={noop}
        onRemove={noop}
        problems={["Wait for review doesn't run on Build Reviewed"]}
      />
    </Aside>
  ),
};

export const WaitForReview: Story = {
  render: () => (
    <Aside>
      <WaitPanel
        onDuplicate={noop}
        step={reviewWait}
        showErrors={false}
        onChange={noop}
        onRemove={noop}
      />
    </Aside>
  ),
};
