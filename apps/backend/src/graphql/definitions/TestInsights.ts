import gqlTag from "graphql-tag";

import { getTestInsights } from "@/test-report/insights";

import type { IResolvers } from "../__generated__/resolver-types";
import { toGraphQLError } from "../util";

const { gql } = gqlTag;

export const typeDefs = gql`
  type TestDayInsights {
    "Start of the day, in the time zone asked for"
    date: DateTime!
    runCount: Int!
    "Median duration of its runs, null when none could be measured"
    durationMs: Int
    "The same runs, had none balanced their shards. An estimate."
    durationWithoutBalancingMs: Int
    "The same runs, had they all balanced their shards. An estimate, at best."
    durationWithBalancingMs: Int
  }

  type ShardedTestRun implements Node {
    id: ID!
    createdAt: DateTime!
    branch: String!
    commit: String!
    balanced: Boolean!
    fastestShardMs: Int!
    slowestShardMs: Int!
  }

  "The test runs of a suite over the last 30 days, today included"
  type TestSuiteInsights {
    "Names the suite in the test reports"
    name: String!
    "The test runner, such as playwright or vitest"
    framework: String!
    runCount: Int!
    "Tests that ran, once per run. Skipped tests don't count."
    testCount: Int!
    "Of those, the ones that passed on a retry"
    flakyTestCount: Int!
    "From the start of a run's slowest shard to its end, null when no run could be measured"
    medianDurationMs: Int
    "Whether some of its runs balanced their shards"
    balanced: Boolean!
    "Estimate of the time balancing saved since the first of the month. Negative when it cost time."
    savedThisMonthMs: Float!
    "Estimate of the time balancing would have saved its runs, at best. Negative when it would have cost time."
    potentialSavingMs: Float!
    "The runs the estimate covers: those of several shards that didn't balance"
    potentialSavingRunCount: Int!
    "One entry per day, the oldest first. The same days for every suite."
    days: [TestDayInsights!]!
    "The latest runs of several shards, the oldest first"
    shardedRuns: [ShardedTestRun!]!
  }

  extend type Project {
    "Test runs reported by the project's CI, and the time balancing their shards saves. Every suite that ran in the last 30 days, the one with the most runs first."
    testInsights(
      "IANA time zone days and months are cut in, such as Europe/Paris"
      timeZone: String!
    ): [TestSuiteInsights!]!
  }
`;

export const resolvers: IResolvers = {
  Project: {
    testInsights: async (project, { timeZone }) => {
      try {
        return await getTestInsights({ projectId: project.id, timeZone });
      } catch (error) {
        throw toGraphQLError(error);
      }
    },
  },
};
