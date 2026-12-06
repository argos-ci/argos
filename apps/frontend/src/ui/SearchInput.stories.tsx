import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { SearchInput } from "./SearchInput";

function StatefulSearchInput(props: { initialValue: string | null }) {
  const [value, setValue] = useState(props.initialValue);
  return (
    <SearchInput
      placeholder="Search branch, commit…"
      value={value}
      onChange={setValue}
    />
  );
}

const meta = {
  title: "UI/SearchInput",
  component: StatefulSearchInput,
  args: { initialValue: null },
} satisfies Meta<typeof StatefulSearchInput>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

export const Filled: Story = {
  args: { initialValue: "feat/checkout" },
};
