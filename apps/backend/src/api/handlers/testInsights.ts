import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { getTestInsights } from "@/test-report/insights";
import { listTestRuns } from "@/test-report/runs";

import { getProjectForAuth, VIEW_PROJECT_ACCESS } from "../auth/project";
import { PageParamsSchema, paginated } from "../schema/primitives/pagination";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { anyTokenOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const ProjectPathSchema = z.object({
  owner: AccountSlug,
  project: ProjectName,
});

const SuiteParamSchema = z.string().optional().meta({
  description: "Restrict to one suite, by the name its test reports give it.",
});

const errorResponses = {
  "400": invalidParameters,
  "401": unauthorized,
  "403": forbidden,
  "404": notFound,
  "500": serverError,
};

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
      "Estimate of the same median, had every run balanced its shards, at best. Null when no run could be estimated.",
  }),
});

const TestSuiteInsightsSchema = z
  .object({
    name: z.string().meta({
      description: "The suite, as its test reports name it.",
    }),
    framework: z.string().meta({
      description: "The test runner, such as `playwright` or `vitest`.",
    }),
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
      description: "Whether some of its runs balanced their shards.",
    }),
    balancedSince: z.iso.datetime().nullable().meta({
      description:
        "When one of its runs first balanced its shards, which can be before the 30 days.",
    }),
    balancedRuns: z
      .object({
        count: z.int(),
        durationMs: z.int().meta({
          description: "Median duration of the runs.",
        }),
        durationWithoutBalancingMs: z.int().meta({
          description:
            "Estimate of the median duration of the same runs, had they not balanced their shards.",
        }),
      })
      .nullable()
      .meta({
        description:
          "The runs that balanced their shards and could be estimated without balancing. Null when none did.",
      }),
    runsBeforeBalancing: z
      .object({
        count: z.int(),
        durationMs: z.int().meta({
          description: "Median duration of the runs.",
        }),
      })
      .nullable()
      .meta({
        description:
          "The runs measured before `balancedSince`, to check the estimate against. Null when there is none in the 30 days.",
      }),
    savedThisMonthMs: z.int().meta({
      description:
        "Estimate of the time balancing saved since the first of the month, in `timeZone`, in milliseconds. Negative when it cost time.",
    }),
    potentialSavingMs: z.int().meta({
      description:
        "Estimate of the time balancing would have saved the runs of several shards that didn't balance, at best, in milliseconds. Negative when it would have cost time.",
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
        "Every suite that ran in the last 30 days, the one with the most runs first.",
    }),
  })
  .meta({ id: "TestInsights" });

export const getTestInsightsOperation = {
  operationId: "getTestInsights",
  summary: "Get a project's test insights",
  description:
    "Find how long each Playwright or Vitest suite of a project takes in CI, and whether balancing its shards pays off: what it saved this month, or what it would save a suite that doesn't balance. The figures of the Test insights page, over the last 30 days.",
  tags: ["Test insights"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: ProjectPathSchema,
    query: z.object({
      suite: SuiteParamSchema,
      timeZone: z.string().optional().meta({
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
    ...errorResponses,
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
    suite: z.string().meta({
      description: "The suite, as its test reports name it.",
    }),
    framework: z.string().meta({
      description: "The test runner, such as `playwright` or `vitest`.",
    }),
    commit: z.string(),
    branch: z.string(),
    prNumber: z.int().nullable().meta({
      description: "The pull request it ran for.",
    }),
    ciProvider: z.string().nullable().meta({
      description: "The CI provider, such as `github-actions`.",
    }),
    runId: z.string().nullable().meta({
      description: "The ID of the CI run.",
    }),
    runAttempt: z.int().nullable().meta({
      description: "The attempt number of the CI run.",
    }),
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
    balancing: z.enum(["on", "off", "mixed"]).nullable().meta({
      description:
        "`on` when every shard ran the tests Argos gave it, `off` when the runner split the tests itself, `mixed` when only some shards balanced. Null until Argos read every shard's report.",
    }),
    balancingSavingMs: z.int().nullable().meta({
      description:
        "Estimate of the time balancing saved the run, or would have saved it when `balancing` is `off`, at best, in milliseconds. Negative when it cost time. Null for a run of one shard, a `mixed` one, one whose shards left out tests or ran some twice, or a runner Argos doesn't balance.",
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
    ...errorResponses,
  },
} satisfies ZodOpenApiOperationObject;

export const getTestInsightsHandler: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/test-insights", async (req, res) => {
    const { suite, timeZone = "UTC" } = req.ctx.query;
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      VIEW_PROJECT_ACCESS,
    );
    const suites = await getTestInsights({ projectId: project.id, timeZone });
    res.send({
      suites: suites
        .filter((insights) => suite === undefined || insights.name === suite)
        .map((insights) => ({
          name: insights.name,
          framework: insights.framework,
          runCount: insights.runCount,
          testCount: insights.testCount,
          flakyTestCount: insights.flakyTestCount,
          medianDurationMs: insights.medianDurationMs,
          balanced: insights.balanced,
          balancedSince: insights.balancedSince?.toISOString() ?? null,
          balancedRuns: insights.balancedRuns,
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
      suite: suite ?? null,
      branch: branch ?? null,
      after: (page - 1) * perPage,
      first: perPage,
    });
    res.send({
      results: runs.results.map((run) => ({
        id: run.id,
        createdAt: run.createdAt.toISOString(),
        suite: run.suite,
        framework: run.framework,
        commit: run.commit,
        branch: run.branch,
        prNumber: run.prNumber,
        ciProvider: run.ciProvider,
        runId: run.runId,
        runAttempt: run.runAttempt,
        shardCount: run.shardTotal,
        durationMs: run.durationMs,
        fastestShardMs: run.fastestShardMs,
        balancing: run.balancing,
        balancingSavingMs: run.balancingSavingMs,
        duplicateTestCount: run.duplicateTestCount,
        unrunTestCount: run.unrunTestCount,
      })),
      pageInfo: { total: runs.total, page, perPage },
    });
  });
};
