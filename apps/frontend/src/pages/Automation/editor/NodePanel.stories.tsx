import type { ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import type { EditorBranchStep, EditorGraph, EditorPath } from "./graph";
import { BranchPanel, PathPanel, TriggerPanel } from "./NodePanel";

// The action panel is left out: it reads the account's channels from Apollo,
// which Storybook does not provide.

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

/** The editor's side panel, as wide as on the page. */
function Aside(props: { children: ReactNode }) {
  return (
    <aside className="w-96 border p-4">
      <fieldset className="flex min-w-0 flex-col gap-5">
        {props.children}
      </fieldset>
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

export const Trigger: Story = {
  render: () => (
    <Aside>
      <TriggerPanel
        trigger={trigger}
        projectBuildNames={projectBuildNames}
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
        canRemove
        projectBuildNames={projectBuildNames}
        showErrors={false}
        readOnly={false}
        onChange={noop}
        onRemove={noop}
      />
    </Aside>
  ),
};

export const Branch: Story = {
  render: () => (
    <Aside>
      <BranchPanel
        branch={branch}
        readOnly={false}
        onSelect={noop}
        onAddPath={noop}
        onRemove={noop}
      />
    </Aside>
  ),
};

export const BranchReadOnly: Story = {
  render: () => (
    <Aside>
      <BranchPanel
        branch={branch}
        readOnly
        onSelect={noop}
        onAddPath={noop}
        onRemove={noop}
      />
    </Aside>
  ),
};
