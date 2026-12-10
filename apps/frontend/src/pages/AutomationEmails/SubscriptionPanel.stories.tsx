import type { Meta, StoryObj } from "@storybook/react-vite";

import { AutomationEmailSubscriptionStatus } from "@/gql/graphql";
import { StandalonePage } from "@/ui/Layout";

import { SubscriptionPanel, type Subscription } from "./SubscriptionPanel";

const subscription: Subscription = {
  email: "design@agency.dev",
  status: AutomationEmailSubscriptionStatus.Pending,
  accountSlug: "acme",
  projectName: "web",
};

const meta = {
  title: "Pages/AutomationEmails/SubscriptionPanel",
  component: SubscriptionPanel,
  args: {
    subscription,
    pending: false,
    failed: false,
    onSubscribedChange: () => {},
  },
  decorators: [
    (Story) => (
      <StandalonePage className="max-w-xl gap-4 text-center text-balance">
        <Story />
      </StandalonePage>
    ),
  ],
} satisfies Meta<typeof SubscriptionPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Pending: Story = {};

export const Confirmed: Story = {
  args: {
    subscription: {
      ...subscription,
      status: AutomationEmailSubscriptionStatus.Confirmed,
    },
  },
};

export const Unsubscribed: Story = {
  args: {
    subscription: {
      ...subscription,
      status: AutomationEmailSubscriptionStatus.Unsubscribed,
    },
  },
};

export const InvalidLink: Story = {
  args: { subscription: null },
};

/** Confirming failed: the address was removed, or the link replaced. */
export const Failed: Story = {
  args: { failed: true },
};
