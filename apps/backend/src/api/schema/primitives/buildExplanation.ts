import { invariant } from "@argos/util/invariant";
import { z } from "zod";

import type { BuildExplanation } from "@/change-explanation/list";
import {
  CHANGE_EXPLANATION_REASON_MAX_LENGTH,
  CHANGE_EXPLANATION_VERDICTS,
} from "@/database/models/ChangeExplanation";

import { AgentSchema, serializeAgent } from "./agent";
import { getUserAccountsByUserId, serializeUser, UserSchema } from "./user";

export const ExplanationVerdictSchema = z
  .enum(CHANGE_EXPLANATION_VERDICTS)
  .meta({
    description:
      "Whether the changes are what the code change intends. `expected`: they are. `unexpected`: they look like a regression. `unsure`: the cause is unclear, a person should look.",
  });

export const ExplanationReasonSchema = z
  .string()
  .trim()
  .min(1)
  .max(CHANGE_EXPLANATION_REASON_MAX_LENGTH)
  .meta({
    description:
      "Why the snapshots changed, in one or two sentences of plain text. Name the cause in the code when you know it.",
  });

export const BuildExplanationSchema = z
  .object({
    id: z.string(),
    buildNumber: z.number().int().meta({
      description:
        "Number of the build it was written on. An earlier build of the branch when the explanation carried over to identical changes. Update or delete it there.",
    }),
    verdict: ExplanationVerdictSchema,
    reason: z.string().meta({ description: "Why the snapshots changed." }),
    screenshotDiffIds: z.array(z.string()).meta({
      description:
        "Ids of the diffs it covers in the requested build, as returned by `listBuildDiffs`.",
    }),
    user: UserSchema.meta({
      description: "The user who wrote it, or whom the agent acted for.",
    }),
    agent: AgentSchema.nullable().meta({
      description:
        "The coding agent that wrote it on the user's behalf. Null when they wrote it themselves.",
    }),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({
    description: "Why some changes of a build happened.",
    id: "BuildExplanation",
  });

export type BuildExplanationPayload = z.infer<typeof BuildExplanationSchema>;

export async function serializeBuildExplanations(
  items: BuildExplanation[],
): Promise<BuildExplanationPayload[]> {
  const accountByUserId = await getUserAccountsByUserId(
    items.map((item) => item.explanation.userId),
  );
  return items.map(({ explanation, buildNumber, screenshotDiffIds }) => {
    const account = accountByUserId.get(explanation.userId);
    invariant(account, "Explanation written by a user without an account");
    return {
      id: explanation.id,
      buildNumber,
      verdict: explanation.verdict,
      reason: explanation.reason,
      screenshotDiffIds,
      user: serializeUser(account),
      agent: serializeAgent(explanation.agent),
      createdAt: explanation.createdAt,
      updatedAt: explanation.updatedAt,
    };
  });
}

export async function serializeBuildExplanation(
  item: BuildExplanation,
): Promise<BuildExplanationPayload> {
  const [serialized] = await serializeBuildExplanations([item]);
  invariant(serialized, "Failed to serialize a build explanation");
  return serialized;
}
