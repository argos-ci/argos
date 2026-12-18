import gqlTag from "graphql-tag";

import { isValidPgBigInt } from "@/database/util/biginteger";
import {
  getTestCaseDays,
  getTestCaseExecutions,
  getTestCaseRankings,
  getTestCaseTotals,
  getTestCaseVariants,
} from "@/test-report/test-case-insights";

import type { IResolvers } from "../__generated__/resolver-types";
import { paginateResult } from "./PageInfo";

const { gql } = gqlTag;

export const typeDefs = gql`
  enum TestCaseOutcome {
    passed
    failed
    "Passed on a retry"
    flaky
    skipped
  }

  type TestCaseDay {
    "UTC day"
    date: Date!
    "Skipped runs don't count"
    runCount: Int!
    passedCount: Int!
    failedCount: Int!
    flakyCount: Int!
    "Mean duration of its runs that passed on their first attempt, null without one"
    meanDurationMs: Int
  }

  "What a test did over the last 90 days"
  type TestCaseTotals {
    "Skipped runs don't count"
    runCount: Int!
    passedCount: Int!
    failedCount: Int!
    "The runs that passed on a retry"
    flakyCount: Int!
    "failedCount over runCount, null without runs"
    failureRate: Float
    "flakyCount over runCount, null without runs"
    flakyRate: Float
    "Mean duration of its runs that passed on their first attempt, null without one"
    meanDurationMs: Int
  }

  "A run of a test by the project's CI"
  type TestCaseExecution implements Node {
    id: ID!
    createdAt: DateTime!
    outcome: TestCaseOutcome!
    "The times it ran, retries included"
    attempts: Int!
    "Of all its attempts"
    durationMs: Int!
    suite: String!
    branch: String!
    commit: String!
    "Identifies the CI, such as github-actions"
    ciProvider: String
    "Identifies the CI run, when the CI gives it"
    runId: String
    runAttempt: Int
  }

  type TestCaseExecutionConnection implements Connection {
    pageInfo: PageInfo!
    edges: [TestCaseExecution!]!
  }

  "A test or a test file, as test reports name it. The duration of a file includes its setup, and adds up the shards of the run that split its tests. Unrelated to Test, a snapshot followed across builds."
  type TestCase implements Node {
    id: ID!
    "Relative to the root of the repository"
    file: String!
    "Titles of its describe blocks, then its own. Empty for a file."
    titlePath: [String!]!
    "The project of the test runner it runs in, such as a browser, when there are some"
    variant: String
    "Names of the suites that ran it"
    suites: [String!]!
    "One entry per day of the last 90 days, the oldest first"
    days: [TestCaseDay!]!
    totals: TestCaseTotals!
    "Its runs over the last 90 days, the latest first"
    executions(
      first: Int = 30
      after: Int = 0
      outcome: TestCaseOutcome
    ): TestCaseExecutionConnection!
  }

  "What a test did over the last 30 days"
  type RankedTestCase {
    testCase: TestCase!
    "Skipped runs don't count"
    runCount: Int!
    failedCount: Int!
    "The runs that passed on a retry"
    flakyCount: Int!
    "Mean duration of its runs that passed on their first attempt, null without one"
    meanDurationMs: Int
    "How much its mean duration changed in the last 7 days from the 23 before: 0.1 when it takes 10% longer. Null when it didn't run in both."
    durationChange: Float
    "UTC day of its last failed run"
    lastFailedOn: Date
    "UTC day of the last run that passed on a retry"
    lastFlakyOn: Date
  }

  type TestCaseRanking {
    "Every test that could be ranked, the ones past the limit included"
    totalCount: Int!
    "The first 50"
    items: [RankedTestCase!]!
  }

  "The tests that ran over the last 30 days, ranked"
  type TestCaseRankings {
    slowestFiles: TestCaseRanking!
    slowestTests: TestCaseRanking!
    "Tests that passed on a retry, the ones that did the most often first"
    flakyTests: TestCaseRanking!
    "Tests that failed, the ones that did the most often first"
    failingTests: TestCaseRanking!
  }

  extend type Project {
    testCaseRankings(
      "Name of the suite to keep"
      suite: String
      "Variant to keep"
      variant: String
    ): TestCaseRankings!
    "Variants of the tests that ran over the last 30 days"
    testCaseVariants("Name of the suite to keep" suite: String): [String!]!
    testCase(id: ID!): TestCase
  }
`;

export const resolvers: IResolvers = {
  Project: {
    testCaseRankings: (project, { suite, variant }) =>
      getTestCaseRankings({
        projectId: project.id,
        suite: suite ?? null,
        variant: variant ?? null,
      }),
    testCaseVariants: (project, { suite }) =>
      getTestCaseVariants({ projectId: project.id, suite: suite ?? null }),
    testCase: async (project, { id }, ctx) => {
      if (!isValidPgBigInt(id)) {
        return null;
      }
      const testCase = await ctx.loaders.TestCase.load(id);
      return testCase?.projectId === project.id ? testCase : null;
    },
  },
  TestCase: {
    suites: (testCase, _args, ctx) =>
      ctx.loaders.TestCaseSuites.load(testCase.id),
    days: (testCase) => getTestCaseDays(testCase.id),
    totals: (testCase) => getTestCaseTotals(testCase.id),
    executions: async (testCase, { first, after, outcome }) => {
      const result = await getTestCaseExecutions({
        testCaseId: testCase.id,
        outcome: outcome ?? null,
        first,
        after,
      });
      return paginateResult({ result, first, after });
    },
  },
};
