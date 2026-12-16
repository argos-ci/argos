import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { loadTestForAuth, VIEW_TEST_ACCESS } from "../auth/test";
import {
  getMetricsPeriodStartDate,
  MetricsPeriodSchema,
} from "../schema/primitives/metrics";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import {
  serializeTestDetails,
  TestDetailsSchema,
  TestId,
} from "../schema/primitives/test";
import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { anyTokenOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

export const getTestOperation = {
  operationId: "getTest",
  summary: "Get a visual test and its flakiness metrics",
  description:
    "Get a visual test with its flakiness metrics over a period: how many auto-approved builds ran it, how many times it changed, and whether the same change keeps coming back. The metrics also come bucketed over time, so you can tell a visual test that has always been flaky from one that started recently. Pair it with `listTestChanges` to see what actually keeps changing.",
  tags: ["Visual tests"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: z.object({
      owner: AccountSlug,
      project: ProjectName,
      testId: TestId,
    }),
    query: z.object({
      metricsPeriod: MetricsPeriodSchema,
    }),
  },
  responses: {
    "200": {
      description: "The visual test and its flakiness metrics",
      content: {
        "application/json": {
          schema: TestDetailsSchema,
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

export const getTest: CreateAPIHandler = ({ get }) => {
  get("/projects/{owner}/{project}/tests/{testId}", async (req, res) => {
    const { test, project } = await loadTestForAuth(
      req.ctx.auth(),
      req.ctx.params,
      VIEW_TEST_ACCESS,
    );

    res.send(
      await serializeTestDetails(test, {
        project,
        metricsFrom: getMetricsPeriodStartDate(req.ctx.query.metricsPeriod),
      }),
    );
  });
};
