import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "@/ui/Button";
import { DialogTrigger } from "@/ui/Dialog";
import { Modal } from "@/ui/Modal";
import { openOverlayParameters } from "@/ui/storyOverlay";

import { StaffSponsorConfirmation } from "./StaffSponsorDialog";

const meta = {
  title: "Pages/Staff/StaffSponsorDialog",
  component: StaffSponsorConfirmation,
  parameters: openOverlayParameters,
  args: {
    teamName: "Acme",
    mode: "enable",
    isTrialing: false,
    onConfirm: async () => {},
  },
  render: (args) => (
    <DialogTrigger defaultOpen>
      <Button>Sponsor plan</Button>
      <Modal>
        <StaffSponsorConfirmation {...args} />
      </Modal>
    </DialogTrigger>
  ),
} satisfies Meta<typeof StaffSponsorConfirmation>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Enable: Story = {};

export const EnableOnTrial: Story = { args: { isTrialing: true } };

export const Disable: Story = { args: { mode: "disable" } };
