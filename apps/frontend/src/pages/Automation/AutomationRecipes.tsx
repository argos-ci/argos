import { Fragment } from "react";
import { clsx } from "clsx";
import { ChevronRightIcon } from "lucide-react";

import { HeadlessLink } from "@/ui/Link";

import { getStepDefinition } from "./editor/actions";
import { getAllSteps } from "./editor/graph";
import { AUTOMATION_RECIPES, type AutomationRecipeId } from "./editor/recipes";
import { getTriggerIcon } from "./editor/steps";

/** Each recipe with its trigger and steps, as the canvas draws them. */
const RECIPE_CARDS = AUTOMATION_RECIPES.map((recipe) => {
  const graph = recipe.createGraph();
  return {
    recipe,
    flow: [
      getTriggerIcon(graph.trigger),
      ...getAllSteps(graph.steps).map((step) => getStepDefinition(step).icon),
    ],
  };
});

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
      {RECIPE_CARDS.map(({ recipe, flow }) => (
        <li key={recipe.id} className="flex">
          <HeadlessLink
            href={getHref(recipe.id)}
            aria-current={currentId === recipe.id ? "page" : undefined}
            className="bg-app border-thin hover:border-hover aria-[current=page]:border-primary aria-[current=page]:ring-primary flex flex-1 flex-col gap-3 rounded-lg p-4 shadow-xs transition-colors aria-[current=page]:ring-1"
          >
            <div aria-hidden className="text-low flex items-center gap-1">
              {flow.map((FlowIcon, index) => (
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
