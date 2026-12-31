import { invariant } from "@argos/util/invariant";
import gqlTag from "graphql-tag";

import { subscribeToExplanationsChanges } from "@/change-explanation/events";
import { Build } from "@/database/models";
import type { ChangeExplanationVerdict } from "@/database/models/ChangeExplanation";

import {
  IChangeExplanationVerdict,
  type IResolvers,
} from "../__generated__/resolver-types";
import { assertCanViewBuild } from "../buildAccess";
import { resolveAgent } from "./Agent";

const { gql } = gqlTag;

export const typeDefs = gql`
  "Whether explained changes are what the code change intends"
  enum ChangeExplanationVerdict {
    "They are what the code change intends"
    EXPECTED
    "They look like a regression"
    UNEXPECTED
    "The cause is unclear, a person should look"
    UNSURE
  }

  "Why some changes happened. Evidence for the reviewer: it approves nothing."
  type ChangeExplanation implements Node {
    id: ID!
    createdAt: DateTime!
    verdict: ChangeExplanationVerdict!
    "Why the snapshots changed, in plain text"
    reason: String!
    "The user who wrote it, or whom the agent acted for"
    user: User!
    "The coding agent that wrote it on the user's behalf, null when they wrote it themselves"
    agent: Agent
  }

  "An explanation, as it applies to one build"
  type BuildExplanation {
    explanation: ChangeExplanation!
    "Number of the build it was written on, an earlier one when it carried over to identical changes"
    buildNumber: Int!
    "The diffs it covers in this build"
    screenshotDiffIds: [ID!]!
  }

  type BuildExplanations {
    "Unexpected first, then unsure, then expected"
    items: [BuildExplanation!]!
    "The changes to review that no explanation covers. Empty when the build has no explanations."
    unexplainedDiffIds: [ID!]!
  }

  extend type Subscription {
    "Emitted when an explanation is added to, updated on or deleted from the given build"
    buildExplanationsChanged(buildId: ID!): Build!
  }
`;

const VERDICTS: Record<ChangeExplanationVerdict, IChangeExplanationVerdict> = {
  expected: IChangeExplanationVerdict.Expected,
  unexpected: IChangeExplanationVerdict.Unexpected,
  unsure: IChangeExplanationVerdict.Unsure,
};

export const resolvers: IResolvers = {
  ChangeExplanation: {
    createdAt: (explanation) => new Date(explanation.createdAt),
    verdict: (explanation) => VERDICTS[explanation.verdict],
    user: async (explanation, _args, ctx) => {
      const account = await ctx.loaders.AccountFromRelation.load({
        userId: explanation.userId,
      });
      invariant(account, "Account not found");
      return account;
    },
    agent: (explanation) => resolveAgent(explanation.agent),
  },
  Subscription: {
    buildExplanationsChanged: {
      subscribe: async (_root, args, ctx) => {
        await assertCanViewBuild(args.buildId, ctx.auth);
        return subscribeToExplanationsChanges(args.buildId);
      },
      resolve: async (_event: unknown, args: { buildId: string }) => {
        const build = await Build.query().findById(args.buildId);
        invariant(build, "Build deleted while subscribed to its explanations");
        return build;
      },
    },
  },
};
