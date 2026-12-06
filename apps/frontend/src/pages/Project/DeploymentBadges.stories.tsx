import type { Meta, StoryObj } from "@storybook/react-vite";

import { DeploymentStatus } from "@/gql/graphql";

import {
  CurrentDeploymentBadge,
  DeploymentStatusDot,
  ExternalDeploymentBadge,
} from "./DeploymentBadges";

const meta = {
  title: "Pages/Project/DeploymentBadges",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Current: Story = {
  render: () => <CurrentDeploymentBadge createdAt="2026-04-18T12:00:00.000Z" />,
};

export const External: Story = {
  render: () => (
    <ExternalDeploymentBadge url="https://web-git-feature.vercel.app/" />
  ),
};

export const StatusDots: Story = {
  render: () => (
    <div className="flex items-center gap-2">
      {Object.values(DeploymentStatus).map((status) => (
        <DeploymentStatusDot key={status} status={status} />
      ))}
    </div>
  ),
};
