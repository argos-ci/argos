import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "@/ui/Button";
import { DialogTrigger } from "@/ui/Dialog";
import { Modal } from "@/ui/Modal";
import { openOverlayParameters } from "@/ui/storyOverlay";

import { DeleteAutomationConfirmation } from "./DeleteAutomation";

const meta = {
  title: "Pages/Automation/DeleteAutomation",
  parameters: openOverlayParameters,
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {
  render: () => (
    <DialogTrigger defaultOpen>
      <Button variant="destructive">Delete</Button>
      <Modal>
        <DeleteAutomationConfirmation
          name="Notify visual changes"
          onDelete={async () => {}}
        />
      </Modal>
    </DialogTrigger>
  ),
};

export const LongName: Story = {
  render: () => (
    <DialogTrigger defaultOpen>
      <Button variant="destructive">Delete</Button>
      <Modal>
        <DeleteAutomationConfirmation
          name="Ask the design team for a review when a release branch has visual changes"
          onDelete={async () => {}}
        />
      </Modal>
    </DialogTrigger>
  ),
};
