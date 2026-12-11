import { ClockIcon, HourglassIcon, SplitIcon } from "lucide-react";

import type { EditorStep } from "./graph";

export type StepDefinition = {
  /** As the step's node and panel name it. */
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  removeLabel: string;
};

/** The steps that aren't actions. */
export const STEPS = {
  branch: {
    label: "Paths",
    addLabel: "Split into paths",
    icon: SplitIcon,
    removeLabel: "Remove paths and their steps",
  },
  delay: {
    label: "Delay",
    addLabel: "Delay",
    icon: ClockIcon,
    removeLabel: "Remove step",
  },
  waitForReview: {
    label: "Wait for review",
    addLabel: "Wait for review",
    icon: HourglassIcon,
    removeLabel: "Remove wait for review and its steps",
  },
} as const satisfies Record<
  Exclude<EditorStep["type"], "action">,
  StepDefinition & { addLabel: string }
>;
