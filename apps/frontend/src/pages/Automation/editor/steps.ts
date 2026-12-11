import {
  CalendarClockIcon,
  ClockIcon,
  HourglassIcon,
  SplitIcon,
  ZapIcon,
} from "lucide-react";

import type { EditorGraph, EditorStep } from "./graph";

export type StepDefinition = {
  /** As the step's node and panel name it. */
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  removeLabel: string;
};

/** Removes a step that has no steps of its own. */
export const REMOVE_STEP_LABEL = "Remove step";

/** The steps that aren't actions, in the order the add-step menu lists them. */
export const STEP_TYPES = [
  "branch",
  "delay",
  "waitForReview",
] as const satisfies Exclude<EditorStep["type"], "action">[];

export const STEPS: Record<
  (typeof STEP_TYPES)[number],
  StepDefinition & {
    /** As the add-step menu names it, when it differs from `label`. */
    addLabel?: string;
  }
> = {
  branch: {
    label: "Paths",
    addLabel: "Split into paths",
    icon: SplitIcon,
    removeLabel: "Remove paths and their steps",
  },
  delay: {
    label: "Delay",
    icon: ClockIcon,
    removeLabel: REMOVE_STEP_LABEL,
  },
  waitForReview: {
    label: "Wait for review",
    icon: HourglassIcon,
    removeLabel: "Remove wait for review and its steps",
  },
};

/** A trigger as the canvas and the recipes draw it. */
export function getTriggerIcon(trigger: EditorGraph["trigger"]) {
  return trigger.schedule ? CalendarClockIcon : ZapIcon;
}
