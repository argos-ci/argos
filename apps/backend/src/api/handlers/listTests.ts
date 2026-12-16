import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { queryActiveTests } from "@/database/services/test";
import { computeTestMetrics } from "@/metrics/test";
import { formatTestId } from "@/util/test-id";

import { getProjectForAuth, VIEW_PROJECT_ACCESS } from "../auth/project";
import {
  MetricsPeriodSchema,
  toMetricsPeriodEnum,
} from "../schema/primitives/metrics";
import { PageParamsSchema, paginated } from "../schema/primitives/pagination";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import { TestSummarySchema } from "../schema/primitives/test";
import {
  getResolvedTestStatuses,
  TestResolutionStatusSchema,
} from "../schema/primitives/test-resolution";
import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { anyTokenOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const ListTestsParams = PageParamsSchema.extend({
  metricsPeriod: MetricsPeriodSchema,
  buildName: z.string().optional().meta({
    description: "Restrict to a single build name.",
  }),
  search: z
    .string()
    .optional()
    .meta({ description: "Match snapshot tests on their name." }),
  resolution: TestResolutionStatusSchema.optional().meta({
    description:
      "Restrict to the snapshot tests with this resolution status, `regressed` to find the fixes that did not hold.",
  }),
});

export const listTestsOperation = {
  operationId: "listTests",
  summary: "List a project's snapshot tests",
  description:
    "List the snapshot tests currently running in a project, flakiest first: those in the latest auto-approved build of their build name. Deleted, renamed or skipped ones drop out. Use it to find what to stabilise: the first page is the project's flakiness backlog.",
  tags: ["Snapshot tests"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: z.object({
      owner: AccountSlug,
      project: ProjectName,
    }),
    query: ListTestsParams,
  },
  responses: {
    "200": {
      description: "List of the project's snapshot tests, flakiest first",
      content: {
        "application/json": {
          schema: paginated(TestSummarySchema),
        },
      },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const listTests: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/tests", async (req, res) => {
    const { page, perPage, metricsPeriod, buildName, search, resolution } =
      req.ctx.query;
    const project = await getProjectForAuth(
      req.ctx.auth(),
      req.ctx.params,
      VIEW_PROJECT_ACCESS,
    );

    // Shared with the GraphQL API — same active-test definition, same ranking.
    const tests = await queryActiveTests({
      projectIds: [project.id],
      period: toMetricsPeriodEnum(metricsPeriod),
      filters: { buildName, search, resolution },
      after: (page - 1) * perPage,
      first: perPage,
    });

    const resolvedStatuses = await getResolvedTestStatuses(
      tests.results.map((test) => test.id),
    );

    res.send({
      results: tests.results.map((test) => ({
        id: formatTestId({ projectName: project.name, testId: test.id }),
        name: test.name,
        buildName: test.buildName,
        // The ranking pass already computed the counts behind the order, so the
        // metrics come back with the row rather than costing a query each.
        metrics: computeTestMetrics(test.metrics),
        resolutionStatus: resolvedStatuses.get(test.id) ?? "unresolved",
      })),
      pageInfo: { total: tests.total, page, perPage },
    });
  });
};
