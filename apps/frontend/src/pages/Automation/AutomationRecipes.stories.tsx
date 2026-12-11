import type { Meta, StoryObj } from "@storybook/react-vite";

import { AutomationRecipes } from "./AutomationRecipes";

const meta = {
  title: "Pages/Automation/AutomationRecipes",
  component: AutomationRecipes,
  args: {
    getHref: (recipeId) => `/acme/web/automations/new?recipe=${recipeId}`,
    className: "w-5xl",
  },
} satisfies Meta<typeof AutomationRecipes>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Recipes: Story = {};

/** On the new rule page, the recipe the editor was opened with. */
export const Current: Story = {
  args: { currentId: "review-reminder" },
};
