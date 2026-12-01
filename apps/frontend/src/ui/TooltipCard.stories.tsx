import { GitCommitIcon } from "@primer/octicons-react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { StoryTitle } from "./StoryTitle";
import { TooltipCard } from "./TooltipCard";

const icon = <GitCommitIcon className="text-low size-4" />;

const examples: {
  title: string;
  props: React.ComponentProps<typeof TooltipCard>;
}[] = [
  {
    title: "Linked, with details",
    props: {
      icon,
      title: "Tighten the checkout spacing",
      suffix: "#1234",
      href: "https://github.com/acme/sparkle/pull/1234",
      details: "Opened 2 days ago",
    },
  },
  {
    title: "Long title",
    props: {
      icon,
      title:
        "Rework the checkout flow so the summary, the shipping options and the payment step share one layout on every breakpoint",
      suffix: "#1234",
      href: "https://github.com/acme/sparkle/pull/1234",
      details: "Opened 2 days ago",
    },
  },
  {
    title: "Without link or details",
    props: { icon, title: "Tighten the checkout spacing", suffix: "#1234" },
  },
];

const meta = {
  title: "UI/TooltipCard",
  component: TooltipCard,
  args: examples[0]?.props,
} satisfies Meta<typeof TooltipCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const States: Story = {
  render: () => (
    <div className="flex flex-col">
      {examples.map((example) => (
        <div key={example.title}>
          <StoryTitle>{example.title}</StoryTitle>
          <div className="bg-app border-thin max-w-sm rounded-md p-2 text-sm">
            <TooltipCard {...example.props} />
          </div>
        </div>
      ))}
    </div>
  ),
};
