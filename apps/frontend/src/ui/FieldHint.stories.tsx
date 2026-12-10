import type { Meta, StoryObj } from "@storybook/react-vite";

import { FieldHint } from "./FieldHint";
import { Label } from "./Label";
import { TextInput } from "./TextInput";

const meta = {
  title: "UI/FieldHint",
  component: FieldHint,
} satisfies Meta<typeof FieldHint>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <div className="flex max-w-sm flex-col">
      <Label htmlFor="channel-id">Channel ID</Label>
      <TextInput
        id="channel-id"
        placeholder="C07VDNT3CTX"
        aria-describedby="channel-id-hint"
      />
      <FieldHint id="channel-id-hint">
        Optional. Used instead of the name when set.
      </FieldHint>
    </div>
  ),
};

export const LongText: Story = {
  render: () => (
    <div className="flex max-w-sm flex-col">
      <Label htmlFor="addresses">Other addresses</Label>
      <TextInput
        id="addresses"
        type="email"
        placeholder="design@example.com"
        aria-describedby="addresses-hint"
      />
      <FieldHint id="addresses-hint">
        For people outside the team. Each new address gets an email asking to
        confirm when you save, and automation emails once it does.
      </FieldHint>
    </div>
  ),
};
