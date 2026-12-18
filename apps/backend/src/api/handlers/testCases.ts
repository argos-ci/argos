import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { TestCase, type Project } from "@/database/models";
import { isValidPgBigInt } from "@/database/util/biginteger";
import { PERIOD_DAYS } from "@/test-report/insights";
import { TEST_CASE_OUTCOMES } from "@/test-report/normalize";
import { getStatsDay } from "@/test-report/partition";
import { RUN_RETENTION_DAYS } from "@/test-report/retention";
import {
  getTestCaseDays,
  getTestCaseExecutions,
  getTestCaseRanking,
  getTestCaseSuites,
  getTestCaseTotals,
  getTestCaseVariants,
  RANKING_LIMIT,
  TREND_DAYS,
  type TestCaseRankingName,
} from "@/test-report/test-case-insights";
import { boom } from "@/util/error";

import { getProjectForAuth, VIEW_PROJECT_ACCESS } from "../auth/project";
import { GitBranchSchema, GitCommitShaSchema } from "../schema/primitives/git";
import { PageParamsSchema, paginated } from "../schema/primitives/pagination";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import {
  SuiteNameSchema,
  SuiteParamSchema,
} from "../schema/primitives/test-suite";
import { accessErrorResponses } from "../schema/util/error";
import { anyTokenOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const ProjectPathSchema = z.object({
  owner: AccountSlug,
  project: ProjectName,
});

const TestCasePathSchema = ProjectPathSchema.extend({
  testCaseId: z.string().meta({
    description: "The ID of the test, as `listTestCases` gives it.",
  }),
});

const RANKING_PARAMS = [
  "slowest-tests",
  "slowest-files",
  "flaky",
  "failing",
] as const;

const RANKINGS: Record<(typeof RANKING_PARAMS)[number], TestCaseRankingName> = {
  "slowest-tests": "slowestTests",
  "slowest-files": "slowestFiles",
  flaky: "flakyTests",
  failing: "failingTests",
};

const MEAN_DURATION_DESCRIPTION =
  "Mean duration of its runs that passed on their first attempt, in milliseconds. Null when none did.";

const TestCaseSchema = z
  .object({
    id: z.string().meta({
      description: "Pass it to `getTestCase` and `listTestCaseRuns`.",
    }),
    file: z.string().meta({
      description: "Path of its file, from the root of the repository.",
    }),
    titlePath: z.array(z.string()).meta({
      description:
        "Titles of its describe blocks, then its own. Empty for a file.",
    }),
    variant: z.string().nullable().meta({
      description:
        "The Playwright or Vitest project it runs in, such as a browser. Null when the runner has none.",
    }),
    suites: z.array(SuiteNameSchema).meta({
      description:
        "The suites that ran it. Suites that run the same file share its tests, and its figures then count the runs of each.",
    }),
    url: z.url().meta({ description: "URL of the test in Argos." }),
  })
  .meta({
    id: "TestCase",
    description:
      "A Playwright or Vitest test, or a test file, as test reports name it. The duration of a file includes its setup, and adds up the shards of a run that split its tests. Unrelated to snapshot tests.",
  });

const RankedTestCaseSchema = TestCaseSchema.extend({
  runCount: z.int().meta({
    description: `Its runs in the last ${PERIOD_DAYS} days. Skipped runs don't count.`,
  }),
  failedCount: z.int().meta({
    description: "The runs that failed on every attempt.",
  }),
  failureRate: z.number().meta({
    description: "`failedCount` over `runCount`, from 0 to 1.",
  }),
  flakyCount: z.int().meta({
    description: "The runs that passed on a retry.",
  }),
  flakyRate: z.number().meta({
    description: "`flakyCount` over `runCount`, from 0 to 1.",
  }),
  meanDurationMs: z.int().nullable().meta({
    description: MEAN_DURATION_DESCRIPTION,
  }),
  durationChange: z
    .number()
    .nullable()
    .meta({
      description: `How much \`meanDurationMs\` changed in the last ${TREND_DAYS} days from the ${PERIOD_DAYS - TREND_DAYS} before: 0.1 when it takes 10% longer. Null when it didn't pass on its first attempt in both.`,
    }),
  lastFailedOn: z.iso.date().nullable().meta({
    description: "UTC day of its last failed run. Null when none failed.",
  }),
  lastFlakyOn: z.iso.date().nullable().meta({
    description:
      "UTC day of its last run that passed on a retry. Null when none did.",
  }),
}).meta({
  id: "RankedTestCase",
  description: `What a test or a test file did over the last ${PERIOD_DAYS} days, today included.`,
});

const TestCaseRankingSchema = z
  .object({
    totalCount: z.int().meta({
      description: `The tests the ranking holds, past the first ${RANKING_LIMIT}.`,
    }),
    testCases: z.array(RankedTestCaseSchema).meta({
      description: `The first ${RANKING_LIMIT} of the ranking.`,
    }),
  })
  .meta({ id: "TestCaseRanking" });

export const listTestCasesOperation = {
  operationId: "listTestCases",
  summary: "List a project's slowest, flaky or failing tests",
  description: `Rank the Playwright and Vitest tests of a project over the last ${PERIOD_DAYS} days: the slowest tests or files, to speed up a suite, or the tests that are flaky or failing, to fix them. The rankings of the Test insights page. Then get a test with \`getTestCase\` for its history. These are the tests your CI runs, not snapshot tests.`,
  tags: ["Test insights"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: ProjectPathSchema,
    query: z.object({
      ranking: z.enum(RANKING_PARAMS).meta({
        description: [
          "How to rank the tests:",
          "- `slowest-tests`: by mean duration, the slowest first.",
          "- `slowest-files`: test files by mean duration, the slowest first.",
          "- `flaky`: the tests that passed on a retry, those that did most often first.",
          "- `failing`: the tests that failed on every attempt, those that did most often first.",
        ].join("\n"),
      }),
      suite: SuiteParamSchema,
      variant: z.string().optional().meta({
        description:
          "Restrict to one variant, as `listTestCaseVariants` lists them.",
      }),
    }),
  },
  responses: {
    "200": {
      description: "The ranking",
      content: {
        "application/json": {
          schema: TestCaseRankingSchema,
        },
      },
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

export const listTestCaseVariantsOperation = {
  operationId: "listTestCaseVariants",
  summary: "List the variants of a project's tests",
  description: `List the Playwright or Vitest projects, such as browsers, that a project's tests ran in over the last ${PERIOD_DAYS} days. Pass one as \`variant\` to \`listTestCases\`.`,
  tags: ["Test insights"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: ProjectPathSchema,
    query: z.object({ suite: SuiteParamSchema }),
  },
  responses: {
    "200": {
      description: "The variants, in alphabetical order",
      content: {
        "application/json": {
          schema: z.object({ variants: z.array(z.string()) }),
        },
      },
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

const TestCaseDaySchema = z.object({
  date: z.iso.date().meta({ description: "UTC day." }),
  runCount: z.int().meta({ description: "Skipped runs don't count." }),
  passedCount: z.int().meta({
    description: "The runs that passed on their first attempt.",
  }),
  failedCount: z.int(),
  flakyCount: z.int(),
  meanDurationMs: z.int().nullable().meta({
    description: MEAN_DURATION_DESCRIPTION,
  }),
});

const TestCaseDetailsSchema = TestCaseSchema.extend({
  runCount: z.int().meta({
    description: `Its runs in the last ${RUN_RETENTION_DAYS} days. Skipped runs don't count.`,
  }),
  passedCount: z.int().meta({
    description: "The runs that passed on their first attempt.",
  }),
  failedCount: z.int().meta({
    description: "The runs that failed on every attempt.",
  }),
  failureRate: z.number().nullable().meta({
    description:
      "`failedCount` over `runCount`, from 0 to 1. Null without runs.",
  }),
  flakyCount: z.int().meta({
    description: "The runs that passed on a retry.",
  }),
  flakyRate: z.number().nullable().meta({
    description:
      "`flakyCount` over `runCount`, from 0 to 1. Null without runs.",
  }),
  meanDurationMs: z.int().nullable().meta({
    description: MEAN_DURATION_DESCRIPTION,
  }),
  days: z.array(TestCaseDaySchema).meta({
    description: `One entry per day of the last ${RUN_RETENTION_DAYS}, the oldest first, days without runs included.`,
  }),
}).meta({
  id: "TestCaseDetails",
  description: `A test or a test file, and what it did over the last ${RUN_RETENTION_DAYS} days, today included.`,
});

export const getTestCaseOperation = {
  operationId: "getTestCase",
  summary: "Get a test and its history",
  description: `Get a Playwright or Vitest test of a project, or a test file, with what it did over the last ${RUN_RETENTION_DAYS} days: its runs, mean duration, flaky rate and failure rate, then day by day. Use it to check that a fix made a test faster or stopped it failing, and \`listTestCaseRuns\` for its runs one by one.`,
  tags: ["Test insights"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: TestCasePathSchema,
  },
  responses: {
    "200": {
      description: "The test and its history",
      content: {
        "application/json": {
          schema: TestCaseDetailsSchema,
        },
      },
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

const TestCaseRunSchema = z
  .object({
    createdAt: z.iso.datetime().meta({
      description: "When the shard that ran it reported.",
    }),
    result: z.enum(TEST_CASE_OUTCOMES).meta({
      description:
        "`passed` on its first attempt, `flaky` when it passed on a retry, `failed` when every attempt failed, `skipped` when it didn't run.",
    }),
    attempts: z.int().meta({
      description: "The times it ran, retries included.",
    }),
    durationMs: z.int().meta({
      description: "Of all its attempts, in milliseconds.",
    }),
    suite: SuiteNameSchema,
    branch: GitBranchSchema,
    commit: GitCommitShaSchema,
    ciProvider: z.string().nullable().meta({
      description: "The CI provider, such as `github-actions`.",
    }),
    runId: z.string().nullable().meta({
      description: "The ID of the CI run.",
    }),
    runAttempt: z.int().nullable().meta({
      description: "The attempt number of the CI run.",
    }),
  })
  .meta({
    id: "TestCaseRun",
    description: "A run of a test, or of a test file, by the project's CI.",
  });

export const listTestCaseRunsOperation = {
  operationId: "listTestCaseRuns",
  summary: "List a test's runs",
  description: `List the runs of a Playwright or Vitest test, or of a test file, over the last ${RUN_RETENTION_DAYS} days, newest first: its result, how long it took, and the suite, branch, commit and CI run. Use it to find when a test started failing, or to check it passes since a fix.`,
  tags: ["Test insights"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: TestCasePathSchema,
    query: PageParamsSchema.extend({
      result: z.enum(TEST_CASE_OUTCOMES).optional().meta({
        description: "Restrict to the runs of this result.",
      }),
    }),
  },
  responses: {
    "200": {
      description: "The test's runs, newest first",
      content: {
        "application/json": {
          schema: paginated(TestCaseRunSchema),
        },
      },
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

/** Serialize these test cases of the project, with the suites that ran them. */
async function createTestCaseSerializer(
  project: Project,
  testCases: TestCase[],
) {
  const [projectUrl, suites] = await Promise.all([
    project.getUrl(),
    getTestCaseSuites(testCases.map((testCase) => testCase.id)),
  ]);
  return (testCase: TestCase) => ({
    id: testCase.id,
    file: testCase.file,
    titlePath: testCase.titlePath,
    variant: testCase.variant,
    suites: suites.get(testCase.id) ?? [],
    url: `${projectUrl}/test-insights/${testCase.id}`,
  });
}

/** A share of runs, null without runs. */
function getRate(count: number, runCount: number) {
  return runCount > 0 ? count / runCount : null;
}

async function getTestCaseForAuth(
  authPromise: Parameters<typeof getProjectForAuth>[0],
  params: z.output<typeof TestCasePathSchema>,
) {
  const { testCaseId, ...projectParams } = params;
  const [project, testCase] = await Promise.all([
    getProjectForAuth(authPromise, projectParams, VIEW_PROJECT_ACCESS),
    isValidPgBigInt(testCaseId) ? TestCase.query().findById(testCaseId) : null,
  ]);
  if (!testCase || testCase.projectId !== project.id) {
    throw boom(404, "Test not found");
  }
  return { project, testCase };
}

export const listTestCasesHandler: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/test-cases", async (req, res) => {
    const { ranking, suite, variant } = req.ctx.query;
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      VIEW_PROJECT_ACCESS,
    );
    const { totalCount, items } = await getTestCaseRanking({
      projectId: project.id,
      ranking: RANKINGS[ranking],
      suite: suite ?? null,
      variant: variant ?? null,
    });
    const serialize = await createTestCaseSerializer(
      project,
      items.map((item) => item.testCase),
    );
    res.send({
      totalCount,
      testCases: items.map((item) => {
        const { runCount, failedCount, flakyCount } = item;
        return {
          ...serialize(item.testCase),
          runCount,
          failedCount,
          failureRate: failedCount / runCount,
          flakyCount,
          flakyRate: flakyCount / runCount,
          meanDurationMs: item.meanDurationMs,
          durationChange: item.durationChange,
          lastFailedOn: item.lastFailedOn && getStatsDay(item.lastFailedOn),
          lastFlakyOn: item.lastFlakyOn && getStatsDay(item.lastFlakyOn),
        };
      }),
    });
  });
};

export const listTestCaseVariantsHandler: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/test-case-variants", async (req, res) => {
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      VIEW_PROJECT_ACCESS,
    );
    const variants = await getTestCaseVariants({
      projectId: project.id,
      suite: req.ctx.query.suite ?? null,
    });
    res.send({ variants });
  });
};

export const getTestCaseHandler: CreateAPIHandler = ({ get }) => {
  get(
    "/projects/{owner}/{project}/test-cases/{testCaseId}",
    async (req, res) => {
      const { project, testCase } = await getTestCaseForAuth(
        req.ctx.auth(),
        req.ctx.params,
      );
      const [serialize, days] = await Promise.all([
        createTestCaseSerializer(project, [testCase]),
        getTestCaseDays(testCase.id),
      ]);
      const totals = getTestCaseTotals(days);
      res.send({
        ...serialize(testCase),
        ...totals,
        failureRate: getRate(totals.failedCount, totals.runCount),
        flakyRate: getRate(totals.flakyCount, totals.runCount),
        days: days.map((day) => ({
          ...day,
          date: getStatsDay(day.date),
        })),
      });
    },
  );
};

export const listTestCaseRunsHandler: CreateAPIHandler = ({ get }) => {
  get(
    "/projects/{owner}/{project}/test-cases/{testCaseId}/runs",
    async (req, res) => {
      const { page, perPage, result } = req.ctx.query;
      const { testCase } = await getTestCaseForAuth(
        req.ctx.auth(),
        req.ctx.params,
      );
      const runs = await getTestCaseExecutions({
        testCaseId: testCase.id,
        outcome: result ?? null,
        after: (page - 1) * perPage,
        first: perPage,
      });
      res.send({
        results: runs.results.map((run) => ({
          createdAt: run.createdAt.toISOString(),
          result: run.outcome,
          attempts: run.attempts,
          durationMs: run.durationMs,
          suite: run.suite,
          branch: run.branch,
          commit: run.commit,
          ciProvider: run.ciProvider,
          runId: run.runId,
          runAttempt: run.runAttempt,
        })),
        pageInfo: { total: runs.total, page, perPage },
      });
    },
  );
};
