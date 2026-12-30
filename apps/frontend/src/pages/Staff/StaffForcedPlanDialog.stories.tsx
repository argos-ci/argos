import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent } from "storybook/test";

import { PlanInterval } from "@/gql/graphql";
import { Button } from "@/ui/Button";
import { DialogTrigger } from "@/ui/Dialog";
import { Modal } from "@/ui/Modal";
import { openOverlayParameters } from "@/ui/storyOverlay";

import {
  StaffForcePlanForm,
  StaffRemoveForcedPlanConfirmation,
} from "./StaffForcedPlanDialog";

function plan(
  id: string,
  displayName: string,
  includedScreenshots: number,
  options?: { interval?: PlanInterval; usageBased?: boolean },
) {
  return {
    __typename: "Plan" as const,
    id,
    displayName,
    includedScreenshots,
    interval: options?.interval ?? PlanInterval.Month,
    usageBased: options?.usageBased ?? false,
  };
}

const openSource = plan("7", "Pro open source", 100_000);

const meta = {
  title: "Pages/Staff/StaffForcedPlanDialog",
  component: StaffForcePlanForm,
  parameters: openOverlayParameters,
  args: {
    teamName: "Acme",
    forcedPlan: null,
    isTrialing: false,
    plans: [
      plan("12", "Enterprise", 1_000_000, { interval: PlanInterval.Year }),
      plan("3", "GitHub - pro S", 15_000),
      plan("4", "GitHub - pro S", 40_000),
      plan("1", "Pro", 35_000, { usageBased: true }),
      openSource,
      plan("8", "Pro open source xl", 1_000_000),
    ],
    onForce: async () => {},
  },
  render: (args) => (
    <DialogTrigger defaultOpen>
      <Button>Force plan</Button>
      <Modal>
        <StaffForcePlanForm {...args} />
      </Modal>
    </DialogTrigger>
  ),
} satisfies Meta<typeof StaffForcePlanForm>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Force: Story = {};

export const ForceOnTrial: Story = { args: { isTrialing: true } };

export const LoadingPlans: Story = { args: { plans: null } };

/** Plans sharing a name are told apart by their quota and their ID. */
export const ChoosingPlan: Story = {
  play: async () => {
    await userEvent.click(await screen.findByRole("combobox"));
    await screen.findByRole("option", { name: /Pro open source xl/ });
  },
};

export const PlanChosen: Story = {
  play: async () => {
    await userEvent.click(await screen.findByRole("combobox"));
    await userEvent.click(
      await screen.findByRole("option", { name: /Pro open source xl/ }),
    );
  },
};

export const NoPlanChosen: Story = {
  play: async () => {
    await userEvent.click(
      await screen.findByRole("button", { name: "Force plan" }),
    );
    await screen.findByText("Plan is required");
  },
};

export const Change: Story = { args: { forcedPlan: openSource } };

export const Remove: Story = {
  render: (args) => (
    <DialogTrigger defaultOpen>
      <Button>Remove forced plan</Button>
      <Modal>
        <StaffRemoveForcedPlanConfirmation
          teamName={args.teamName}
          forcedPlan={openSource}
          onConfirm={async () => {}}
        />
      </Modal>
    </DialogTrigger>
  ),
};
