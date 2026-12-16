import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, screen, userEvent } from "storybook/test";

import { openOverlayParameters, OverlayStage } from "@/ui/storyOverlay";

import { AiPromptMenu } from "./AiPromptMenu";

const meta = {
  title: "Containers/AiPromptMenu",
  component: AiPromptMenu,
  args: {
    prompts: [
      {
        label: "Review build",
        name: "review prompt",
        prompt: "Review build 42 of acme/web.",
      },
      {
        label: "Handle comments",
        name: "comments prompt",
        prompt: "Handle the comments left on build 42 of acme/web.",
      },
    ],
  },
} satisfies Meta<typeof AiPromptMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {};

export const Open: Story = {
  parameters: openOverlayParameters,
  render: (args) => (
    <OverlayStage>
      <AiPromptMenu {...args} />
    </OverlayStage>
  ),
  play: async () => {
    await userEvent.click(
      screen.getByRole("button", { name: "Hand to an agent" }),
    );
    await expect(
      await screen.findByRole("listbox", { name: "Agent prompts" }),
    ).toBeVisible();
  },
};

/** Someone who copied the last prompt is offered copying first. */
export const OpenAfterCopying: Story = {
  ...Open,
  beforeEach: () => {
    window.localStorage.setItem("aiPromptTarget", JSON.stringify("copy"));
    return () => {
      window.localStorage.removeItem("aiPromptTarget");
    };
  },
};
