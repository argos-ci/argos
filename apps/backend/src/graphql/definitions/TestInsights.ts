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
    "The same runs, had they all balanced their shards. An estimate."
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
    "Estimate of what its slowest shard would have taken without balancing: what it took, for a run that didn't balance"
    durationWithoutBalancingMs: Int!
  }

  "The median time the tests of a shard take, on a machine of the usual speed"
  type TestShardSplit {
    "The tests Argos gives the shard"
    balancedMs: Int!
    "The tests the runner gives it on its own"
    unbalancedMs: Int!
  }

  "The runs that balanced their shards, and could be estimated without"
  type BalancedTestRuns {
    count: Int!
    "Median duration of the runs"
    durationMs: Int!
    "The same runs, had they not balanced their shards. An estimate."
    durationWithoutBalancingMs: Int!
    "The first shard first. Empty until one of the runs is analyzed for it."
    shards: [TestShardSplit!]!
  }

  "The runs of several shards that didn't balance them, and could be estimated with"
  type UnbalancedTestRuns {
    count: Int!
    "Median duration of the runs"
    durationMs: Int!
    "The same runs, had they balanced their shards. An estimate."
    durationWithBalancingMs: Int!
    "The first shard first. Empty until one of the runs is analyzed for it."
    shards: [TestShardSplit!]!
  }

  "The runs measured before one first balanced its shards"
  type TestRunsBeforeBalancing {
    count: Int!
    "Median duration of the runs"
    durationMs: Int!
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
    "When one of its runs first balanced its shards, which can be before the 30 days"
    balancedSince: DateTime
    balancedRuns: BalancedTestRuns
    unbalancedRuns: UnbalancedTestRuns
    runsBeforeBalancing: TestRunsBeforeBalancing
    "Estimate of the time balancing saved since the first of the month. Negative when it cost time."
    savedThisMonthMs: Float!
    "Estimate of the time balancing would have saved its runs. Negative when it would have cost time."
    potentialSavingMs: Float!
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
