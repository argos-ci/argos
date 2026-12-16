import { assertNever } from "@argos/util/assertNever";
import gqlTag from "graphql-tag";

import { resolveTest, unresolveTest } from "@/test-resolution/resolve";
import { GIT_COMMIT_SHA_REGEX } from "@/util/validation";

import {
  ITestResolutionStatus,
  type IResolvers,
} from "../__generated__/resolver-types";
import { getTestForUser } from "../testAccess";
import { badUserInput, unauthenticated } from "../util";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum TestResolutionStatus {
    "Marked as fixed, and no build containing the fix saw it flake since"
    RESOLVED
    "A build containing the fix saw it flake again: one of its recurring changes, or changes as often as before the fix"
    REGRESSED
  }

  type TestResolutionPullRequest {
    number: Int!
    url: String!
  }

  "Whether a test was marked as fixed, and whether it flaked again since. Its history is in the test's trails"
  type TestResolution implements Node {
    id: ID!
    status: TestResolutionStatus!
  }

  extend type Test {
    "Whether the test was marked as fixed, and whether it flaked again since. Null when unresolved"
    resolution: TestResolution
  }

  input ResolveTestInput {
    testId: ID!
    "Full SHA of the commit carrying the fix. Omit it to resolve from now on"
    commit: String
  }

  input UnresolveTestInput {
    testId: ID!
  }

  extend type Mutation {
    "Mark a test as fixed: Argos tells its followers when it flakes again"
    resolveTest(input: ResolveTestInput!): Test!
    "Mark a test as not fixed"
    unresolveTest(input: UnresolveTestInput!): Test!
  }
`;

export const resolvers: IResolvers = {
  Test: {
    resolution: async (test, _args, ctx) => {
      return ctx.loaders.TestResolution.load(test.id);
    },
  },
  TestResolution: {
    status: (resolution) => {
      switch (resolution.status) {
        case "resolved":
          return ITestResolutionStatus.Resolved;
        case "regressed":
          return ITestResolutionStatus.Regressed;
        default:
          return assertNever(resolution.status);
      }
    },
  },
  Mutation: {
    resolveTest: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      const commit = args.input.commit?.trim().toLowerCase() || null;
      if (commit && !GIT_COMMIT_SHA_REGEX.test(commit)) {
        throw badUserInput(
          "Enter the full commit SHA: 40 hexadecimal characters, or 64 for a SHA-256 repository.",
        );
      }
      const test = await getTestForUser({
        id: args.input.testId,
        auth,
        permission: "review",
        message: "You do not have permission to resolve this visual test",
      });
      await resolveTest({
        test,
        userId: auth.user.id,
        actor: auth,
        commit,
        pullRequest: null,
      });
      return test;
    },
    unresolveTest: async (_root, args, ctx) => {
      const { auth } = ctx;
      if (!auth) {
        throw unauthenticated();
      }
      const test = await getTestForUser({
        id: args.input.testId,
        auth,
        permission: "review",
        message: "You do not have permission to unresolve this visual test",
      });
      await unresolveTest({ test, actor: auth });
      return test;
    },
  },
};
