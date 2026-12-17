import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { FlaskConicalIcon, MonitorIcon } from "lucide-react";

import { FilterSelect } from "./FilterSelect";

const options = [
  {
    value: "e2e",
    label: "e2e",
    icon: <MonitorIcon className="size-4" />,
  },
  {
    value: "unit",
    label: "unit",
    icon: <FlaskConicalIcon className="size-4" />,
  },
];

function StatefulFilterSelect(props: { initialValue: string | null }) {
  const [value, setValue] = useState(props.initialValue);
  return (
    <FilterSelect
      aria-label="Suite"
      allLabel="All suites"
      options={options}
      value={value}
      onChange={setValue}
    />
  );
}

const meta = {
  title: "UI/FilterSelect",
  component: StatefulFilterSelect,
  args: { initialValue: null },
} satisfies Meta<typeof StatefulFilterSelect>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NoFilter: Story = {};

export const Filtered: Story = { args: { initialValue: "e2e" } };

/** Filtered on a suite that stopped running: it stays listed. */
export const RemovedOption: Story = { args: { initialValue: "nightly" } };
