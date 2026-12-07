import type { Meta, StoryObj } from "@storybook/react-vite";

import { DeploymentEnvironment, DeploymentStatus } from "@/gql/graphql";

import { DeploymentSection } from "./DeploymentSection";

const meta = {
  title: "Pages/Build/DeploymentSection",
  component: DeploymentSection,
  decorators: [
    (Story) => (
      <div className="max-w-sm p-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DeploymentSection>;

export default meta;
type Story = StoryObj<typeof meta>;

export const HostedByArgos: Story = {
  args: {
    build: {
      __typename: "Build",
      deployment: {
        __typename: "Deployment",
        id: "dep_1",
        url: "https://sparkle-acme-preview-main.argos-ci.live/",
        status: DeploymentStatus.Ready,
        environment: DeploymentEnvironment.Preview,
        external: false,
      },
    },
  },
};

export const External: Story = {
  args: {
    build: {
      __typename: "Build",
      deployment: {
        __typename: "Deployment",
        id: "dep_2",
        url: "https://web-git-checkout-redesign.vercel.app/",
        status: DeploymentStatus.Ready,
        environment: DeploymentEnvironment.Preview,
        external: true,
      },
    },
  },
};

export const NoDeployment: Story = {
  args: { build: { __typename: "Build", deployment: null } },
};
