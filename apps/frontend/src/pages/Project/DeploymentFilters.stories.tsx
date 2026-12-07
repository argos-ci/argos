import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { DeploymentEnvironment, DeploymentStatus } from "@/gql/graphql";

import {
  DeploymentFilters,
  type DeploymentFiltersValue,
} from "./DeploymentFilters";

function StatefulDeploymentFilters(props: {
  initialValue: DeploymentFiltersValue;
  showHosting: boolean;
}) {
  const [value, setValue] = useState(props.initialValue);
  return (
    <div className="flex flex-wrap gap-4">
      <DeploymentFilters
        value={value}
        onChange={(next) => setValue((previous) => ({ ...previous, ...next }))}
        showHosting={props.showHosting}
      />
    </div>
  );
}

const noFilters: DeploymentFiltersValue = {
  environment: null,
  status: null,
  external: null,
  search: null,
};

const meta = {
  title: "Pages/Project/DeploymentFilters",
  component: StatefulDeploymentFilters,
  args: { initialValue: noFilters, showHosting: true },
} satisfies Meta<typeof StatefulDeploymentFilters>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NoFilters: Story = {};

export const Filtered: Story = {
  args: {
    initialValue: {
      environment: DeploymentEnvironment.Preview,
      status: DeploymentStatus.Error,
      external: true,
      search: "feat/checkout",
    },
  },
};

export const HostingOff: Story = {
  args: { showHosting: false },
};
