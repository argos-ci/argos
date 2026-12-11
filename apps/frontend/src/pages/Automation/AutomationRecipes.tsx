import { Fragment, type ComponentType } from "react";
import { clsx } from "clsx";
import {
  CalendarClockIcon,
  ChevronRightIcon,
  HourglassIcon,
  MailIcon,
  ZapIcon,
} from "lucide-react";

import { SlackColoredLogo } from "@/containers/Slack";
import { HeadlessLink } from "@/ui/Link";

import { AUTOMATION_RECIPES, type AutomationRecipeId } from "./editor/recipes";

type Icon = ComponentType<{ className?: string }>;

/** The trigger, then each step the recipe runs, as the canvas draws them. */
const RECIPE_FLOWS: Record<AutomationRecipeId, Icon[]> = {
  "slack-review": [ZapIcon, SlackColoredLogo],
  "review-reminder": [ZapIcon, HourglassIcon, SlackColoredLogo],
  "weekly-summary": [CalendarClockIcon, MailIcon],
  "test-regressed": [ZapIcon, SlackColoredLogo],
};

/** Rules to start from, each a link opening the editor with it. */
export function AutomationRecipes(props: {
  getHref: (recipeId: AutomationRecipeId) => string;
  /** The recipe the editor below was opened with. */
  currentId?: AutomationRecipeId | null;
  className?: string;
}) {
  const { getHref, currentId, className } = props;
  return (
    <ul
      aria-label="Recipes"
      className={clsx(
        // Sized by the space it gets, not the viewport: the empty state is
        // narrow, and a card must fit its row of step icons.
        "grid w-full grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-3 text-left",
        className,
      )}
    >
      {AUTOMATION_RECIPES.map((recipe) => (
        <li key={recipe.id} className="flex">
          <HeadlessLink
            href={getHref(recipe.id)}
            aria-current={currentId === recipe.id ? "page" : undefined}
            className="bg-app border-thin hover:border-hover aria-[current=page]:border-primary aria-[current=page]:ring-primary flex flex-1 flex-col gap-3 rounded-lg p-4 shadow-xs transition-colors aria-[current=page]:ring-1"
          >
            <div aria-hidden className="text-low flex items-center gap-1">
              {RECIPE_FLOWS[recipe.id].map((FlowIcon, index) => (
                <Fragment key={index}>
                  {index > 0 && <ChevronRightIcon className="size-3" />}
                  <span className="bg-subtle flex size-7 items-center justify-center rounded-md border">
                    <FlowIcon className="text-default size-3.5" />
                  </span>
                </Fragment>
              ))}
            </div>
            <div className="flex flex-col gap-1">
              <div className="text-sm font-medium">{recipe.name}</div>
              <div className="text-low text-sm text-pretty">
                {recipe.description}
              </div>
            </div>
          </HeadlessLink>
        </li>
      ))}
    </ul>
  );
}
