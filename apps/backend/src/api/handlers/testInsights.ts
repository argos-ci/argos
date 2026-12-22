import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { TEST_RUN_BALANCINGS } from "@/database/models";
import { getTestInsights } from "@/test-report/insights";
import { listTestRuns } from "@/test-report/runs";

import { getProjectForAuth, VIEW_PROJECT_ACCESS } from "../auth/project";
import { GitBranchSchema, GitCommitShaSchema } from "../schema/primitives/git";
import { PageParamsSchema, paginated } from "../schema/primitives/pagination";
import { ProjectPathSchema } from "../schema/primitives/project";
import {
  CiRunFields,
  SuiteNameSchema,
  SuiteParamSchema,
} from "../schema/primitives/test-run";
import { accessErrorResponses } from "../schema/util/error";
import { anyTokenOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const FrameworkSchema = z.string().meta({
  description: "The test runner, such as `playwright` or `vitest`.",
});

const DURATION_DESCRIPTION =
  "From the start of a run's slowest shard to its end, in milliseconds.";

const MEASURED_RUNS_DESCRIPTION =
  "It leaves out the runs that can't tell how long the suite takes: stopped, or whose shards left out tests or ran some twice.";

const TestDayInsightsSchema = z.object({
  date: z.iso.datetime().meta({
    description: "Start of the day: midnight in `timeZone`.",
  }),
  runCount: z.int(),
  durationMs: z
    .int()
    .nullable()
    .meta({
      description: `Median duration of the day's runs. Null when none could be measured. ${MEASURED_RUNS_DESCRIPTION}`,
    }),
  durationWithoutBalancingMs: z.int().nullable().meta({
    description:
      "Estimate of the same median, had no run balanced its shards. Null when no run could be estimated.",
  }),
  durationWithBalancingMs: z.int().nullable().meta({
    description:
      "Estimate of the same median, had every run balanced its shards. Null when no run could be estimated.",
  }),
});

const RunsSchema = z.object({
  count: z.int(),
  durationMs: z.int().meta({ description: "Median duration of the runs." }),
});

const ShardsSchema = z
  .array(
    z.object({
      balancedMs: z.int().meta({
        description: "With the tests Argos gives the shard.",
      }),
      unbalancedMs: z.int().meta({
        description: "With the tests the runner gives it on its own.",
      }),
    }),
  )
  .meta({
    description:
      "How the tests split between the shards, the first shard first: the median time the tests of each take in milliseconds, on a machine of the usual speed. One of the two splits is an estimate. Covers the runs of as many shards as the latest one. Empty until Argos analyzes one of the runs for it.",
  });

const TestSuiteInsightsSchema = z
  .object({
    name: SuiteNameSchema,
    framework: FrameworkSchema,
    runCount: z.int(),
    testCount: z.int().meta({
      description:
        "Playwright or Vitest tests that ran, once per run. Skipped tests don't count.",
    }),
    flakyTestCount: z.int().meta({
      description: "Of those, the ones that passed on a retry.",
    }),
    medianDurationMs: z
      .int()
      .nullable()
      .meta({
        description: `Median duration of its runs. ${DURATION_DESCRIPTION} ${MEASURED_RUNS_DESCRIPTION} Null when no run could be measured.`,
      }),
    balanced: z.boolean().meta({
      description:
        "Whether some of its runs balanced their shards, every shard or only some.",
    }),
    balancedSince: z.iso.datetime().nullable().meta({
      description:
        "When one of its runs first balanced its shards, every shard or only some, which can be before the 30 days.",
    }),
    balancedRuns: RunsSchema.extend({
      durationWithoutBalancingMs: z.int().meta({
        description:
          "Estimate of the median duration of the same runs, had they not balanced their shards.",
      }),
      shards: ShardsSchema,
    })
      .nullable()
      .meta({
        description:
          "The runs that balanced every shard and could be estimated without balancing. Null when none did: a run where only some shards balanced has no estimate.",
      }),
    unbalancedRuns: RunsSchema.extend({
      durationWithBalancingMs: z.int().meta({
        description:
          "Estimate of the median duration of the same runs, had they balanced their shards.",
      }),
      shards: ShardsSchema,
    })
      .nullable()
      .meta({
        description:
          "The runs of several shards that didn't balance and could be estimated with balancing. Null when there is none.",
      }),
    runsBeforeBalancing: RunsSchema.nullable().meta({
      description:
        "The runs measured before `balancedSince`, to check the estimate against. Null when there is none in the 30 days.",
    }),
    savedThisMonthMs: z.int().meta({
      description:
        "Estimate of the time balancing saved since the first of the month, in `timeZone`, in milliseconds. Negative when it cost time.",
    }),
    potentialSavingMs: z.int().meta({
      description:
        "Estimate of the time balancing would have saved the runs of several shards that didn't balance, in milliseconds. Negative when it would have cost time.",
    }),
    potentialSavingRunCount: z.int().meta({
      description: "The runs `potentialSavingMs` covers.",
    }),
    days: z.array(TestDayInsightsSchema).meta({
      description:
        "One entry per day, the oldest first, days without runs included.",
    }),
  })
  .meta({
    id: "TestSuiteInsights",
    description:
      "The runs of a Playwright or Vitest suite over the last 30 days, today included, and the time balancing its shards saves.",
  });

const TestInsightsSchema = z
  .object({
    suites: z.array(TestSuiteInsightsSchema).meta({
      description:
        "Every suite that ran in the last 30 days, the one with the most runs first. Empty when `suite` names none of them.",
    }),
  })
  .meta({ id: "TestInsights" });

export const getTestInsightsOperation = {
  operationId: "getTestInsights",
  summary: "Get a project's test insights",
  description:
    "Find how long each Playwright or Vitest suite of a project takes in CI, and whether balancing its shards pays off: what it saved this month, or what it would save a suite that doesn't balance. The figures at the top of the Test insights page, over the last 30 days. Its slowest, flaky and failing tests are in `listTestCases`.",
  tags: ["Test insights"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: ProjectPathSchema,
    query: z.object({
      suite: SuiteParamSchema,
      timeZone: z.string().default("UTC").meta({
        description:
          "IANA time zone that days and months start in, such as `Europe/Paris`. Defaults to UTC.",
      }),
    }),
  },
  responses: {
    "200": {
      description: "The project's test insights, suite by suite",
      content: {
        "application/json": {
          schema: TestInsightsSchema,
        },
      },
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

const TestRunSchema = z
  .object({
    id: z.string().meta({
      description: "The `testRunId` of the run's test reports.",
    }),
    createdAt: z.iso.datetime().meta({
      description: "When the first of its shards reported.",
    }),
    suite: SuiteNameSchema,
    framework: FrameworkSchema,
    commit: GitCommitShaSchema,
    branch: GitBranchSchema,
    prNumber: z.int().nullable().meta({
      description: "The pull request it ran for.",
    }),
    ...CiRunFields,
    shardCount: z.int().meta({
      description: "How many shards the run has.",
    }),
    durationMs: z
      .int()
      .nullable()
      .meta({
        description: `${DURATION_DESCRIPTION} Null until every shard reported, or when a report gives no duration.`,
      }),
    fastestShardMs: z.int().nullable().meta({
      description:
        "Duration of its fastest shard, in milliseconds: far below `durationMs` when the shards are unbalanced. Null when `durationMs` is.",
    }),
    balancing: z.enum(TEST_RUN_BALANCINGS).nullable().meta({
      description:
        "`on` when every shard ran the tests Argos gave it, `off` when the runner split the tests itself, `mixed` when only some shards balanced. Null until Argos read every shard's report.",
    }),
    balancingSavingMs: z.int().nullable().meta({
      description:
        "Estimate of the time balancing saved the run, or would have saved it when `balancing` is `off`, in milliseconds. Negative when it cost time. Add it to the `durationMs` of an `on` run for its duration without balancing, subtract it from that of an `off` run for its duration balanced. Null for a run of one shard, a `mixed` one, one whose shards left out tests or ran some twice, one whose tests ran in no other run, or a runner Argos doesn't balance.",
    }),
    duplicateTestCount: z.int().nullable().meta({
      description:
        "Tests that several shards ran, leaving out Playwright setup projects, which run on every shard. Null until Argos read every shard's report.",
    }),
    unrunTestCount: z.int().nullable().meta({
      description:
        "Tests a shard planned and left out, as when the run was stopped. Null when the reports don't say what they planned.",
    }),
  })
  .meta({
    id: "TestRun",
    description:
      "A CI run of a Playwright or Vitest suite: the test reports of its shards.",
  });

export const listTestRunsOperation = {
  operationId: "listTestRuns",
  summary: "List a project's test runs",
  description:
    "List the CI runs of a project's Playwright or Vitest suites, newest first: how long each took, whether it balanced its shards and what that saved. Use it to find the slow runs. Argos keeps runs for 90 days.",
  tags: ["Test insights"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: ProjectPathSchema,
    query: PageParamsSchema.extend({
      suite: SuiteParamSchema,
      branch: z.string().optional().meta({
        description: "Restrict to the runs of this branch.",
      }),
    }),
  },
  responses: {
    "200": {
      description: "The project's test runs, newest first",
      content: {
        "application/json": {
          schema: paginated(TestRunSchema),
        },
      },
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

export const getTestInsightsHandler: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/test-insights", async (req, res) => {
    const { suite, timeZone } = req.ctx.query;
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      VIEW_PROJECT_ACCESS,
    );
    const suites = await getTestInsights({
      projectId: project.id,
      suite,
      timeZone,
    });
    res.send({
      suites: suites.map((insights) => ({
        name: insights.name,
        framework: insights.framework,
        runCount: insights.runCount,
        testCount: insights.testCount,
        flakyTestCount: insights.flakyTestCount,
        medianDurationMs: insights.medianDurationMs,
        balanced: insights.balanced,
        balancedSince: insights.balancedSince?.toISOString() ?? null,
        balancedRuns: insights.balancedRuns,
        unbalancedRuns: insights.unbalancedRuns,
        runsBeforeBalancing: insights.runsBeforeBalancing,
        savedThisMonthMs: insights.savedThisMonthMs,
        potentialSavingMs: insights.potentialSavingMs,
        potentialSavingRunCount: insights.potentialSavingRunCount,
        days: insights.days.map((day) => ({
          date: day.date.toISOString(),
          runCount: day.runCount,
          durationMs: day.durationMs,
          durationWithoutBalancingMs: day.durationWithoutBalancingMs,
          durationWithBalancingMs: day.durationWithBalancingMs,
        })),
      })),
    });
  });
};

export const listTestRunsHandler: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/test-runs", async (req, res) => {
    const { page, perPage, suite, branch } = req.ctx.query;
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      VIEW_PROJECT_ACCESS,
    );
    const runs = await listTestRuns({
      projectId: project.id,
      suite,
      branch,
      after: (page - 1) * perPage,
      first: perPage,
    });
    res.send({
      results: runs.results.map((run) => ({
        ...run,
        createdAt: run.createdAt.toISOString(),
      })),
      pageInfo: { total: runs.total, page, perPage },
    });
  });
};
