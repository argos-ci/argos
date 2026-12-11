import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen } from "storybook/test";

import { Label } from "./Label";
import { MultiSelect, type MultiSelectOption } from "./MultiSelect";
import { openOverlayParameters } from "./storyOverlay";

function Initial(props: { name: string; color: string }) {
  return (
    <span
      className="flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
      style={{ backgroundColor: props.color }}
    >
      {props.name.charAt(0)}
    </span>
  );
}

const PEOPLE: MultiSelectOption[] = [
  ["ada", "Ada Lovelace", "ada-lovelace", "#7c3aed"],
  ["grace", "Grace Hopper", "grace-hopper", "#0891b2"],
  ["alan", "Alan Turing", "alan-turing", "#ea580c"],
  ["katherine", "Katherine Johnson", "kjohnson", "#16a34a"],
].map(([value = "", label = "", description, color = ""]) => ({
  value,
  label,
  description,
  icon: <Initial name={label} color={color} />,
}));

function MultiSelectFixture(props: {
  defaultValue: string[];
  invalid?: boolean;
}) {
  const [value, setValue] = useState(props.defaultValue);
  return (
    <div className="flex w-96 flex-col">
      <Label id="reviewers-label">Reviewers</Label>
      <MultiSelect
        aria-labelledby="reviewers-label"
        options={PEOPLE}
        value={value}
        onChange={setValue}
        invalid={props.invalid}
        getMissingOption={() => ({ label: "Former member" })}
        addLabel="Add reviewer"
        searchPlaceholder="Search members…"
        noResultsPlaceholder="No members found"
      />
    </div>
  );
}

const meta = {
  title: "UI/MultiSelect",
  component: MultiSelectFixture,
  args: { defaultValue: ["ada", "grace"] },
} satisfies Meta<typeof MultiSelectFixture>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  args: { defaultValue: [] },
};

export const Chosen: Story = {};

/** Someone chosen who is no longer an option keeps their chip. */
export const MissingOption: Story = {
  args: { defaultValue: ["ada", "linus"], invalid: true },
};

/** More than a line of chips wraps, the button after the last. */
export const Wrapping: Story = {
  args: { defaultValue: ["ada", "grace", "alan", "katherine"] },
};

export const Open: Story = {
  parameters: openOverlayParameters,
  play: async ({ userEvent }) => {
    await userEvent.click(
      await screen.findByRole("button", { name: "Add reviewer" }),
    );
    await screen.findByRole("listbox", { name: "Add reviewer" });
  },
};
