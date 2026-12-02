import type { ComponentProps } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { BuildAbortReason, BuildMode, BuildStatus } from "@/gql/graphql";
import { StoryTitle } from "@/ui/StoryTitle";

import { BuildStatusDescription } from "./BuildStatusDescription";

type Build = ComponentProps<typeof BuildStatusDescription>["build"];

// Refused while it was still receiving screenshots, so the build job never
// gave it a type.
const abortedBuild = {
  __typename: "Build",
  type: null,
  status: BuildStatus.Aborted,
  mode: BuildMode.Ci,
  abortReason: BuildAbortReason.OutOfCapacity,
  stats: null,
  parallel: null,
  reviews: [],
} satisfies Build;

const examples: { title: string; build: Build }[] = [
  {
    title: "Aborted: no plan",
    build: { ...abortedBuild, abortReason: BuildAbortReason.NoPlan },
  },
  { title: "Aborted: out of capacity", build: abortedBuild },
  {
    title: "Aborted: spend limit",
    build: { ...abortedBuild, abortReason: BuildAbortReason.SpendLimit },
  },
  {
    title: "Aborted: no reason recorded",
    build: { ...abortedBuild, abortReason: null },
  },
];

const meta = {
  title: "Containers/BuildStatusDescription",
  component: BuildStatusDescription,
  args: { build: abortedBuild },
} satisfies Meta<typeof BuildStatusDescription>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Aborted: Story = {
  render: () => (
    <div className="flex max-w-md flex-col">
      {examples.map((example) => (
        <div key={example.title}>
          <StoryTitle>{example.title}</StoryTitle>
          <p className="text-sm">
            <BuildStatusDescription build={example.build} />
          </p>
        </div>
      ))}
    </div>
  ),
};
