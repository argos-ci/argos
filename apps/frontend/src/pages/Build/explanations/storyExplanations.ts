import { ChangeExplanationVerdict } from "@/gql/graphql";
import { jane } from "@/ui/storyUsers";

import type { BuildExplanation } from "./explanations";

export function createStoryExplanation(
  input: Pick<BuildExplanation["explanation"], "id"> &
    Partial<BuildExplanation["explanation"]>,
): BuildExplanation {
  return {
    __typename: "BuildExplanation",
    buildNumber: 128,
    screenshotDiffIds: [],
    explanation: {
      __typename: "ChangeExplanation",
      createdAt: "2026-12-16T09:00:00.000Z",
      verdict: ChangeExplanationVerdict.Expected,
      reason:
        "Symbols now render in Inter: `tokens.css` no longer falls back to the system font.",
      agent: { __typename: "Agent", id: "claude-code", name: "Claude Code" },
      user: jane,
      ...input,
    },
  };
}
