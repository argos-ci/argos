import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { loadBuildForAuth, VIEW_BUILD_ACCESS } from "../auth/build";
import { BuildNumber } from "../schema/primitives/build";
import {
  BuildSummaryParamsSchema,
  BuildSummarySchema,
  serializeBuildSummary,
} from "../schema/primitives/build-summary";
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

export const getBuildSummaryOperation = {
  operationId: "getBuildSummary",
  summary: "Get a compact summary of a build",
  description:
    "Get what changed in a build and where to look for the reason, in one compact response: its pull request, its baseline build, the changes that need a review with those that look alike together, where each one changed, an earlier build with identical changes and how it was reviewed, and what differs in the browser or the SDK. Start here to review a build. Use `listBuildDiffs` for the full metadata of each snapshot, or for the diffs a group leaves out.",
  tags: ["Builds"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: z.object({
      owner: AccountSlug,
      project: ProjectName,
      buildNumber: BuildNumber,
    }),
    query: BuildSummaryParamsSchema,
  },
  responses: {
    "200": {
      description: "Summary of the build",
      content: {
        "application/json": {
          schema: BuildSummarySchema,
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

export const getBuildSummary: CreateAPIHandler = ({ get }) => {
  return get(
    "/projects/{owner}/{project}/builds/{buildNumber}/summary",
    async (req, res) => {
      const { build, project } = await loadBuildForAuth(
        req.ctx.auth(),
        req.ctx.params,
        VIEW_BUILD_ACCESS,
      );
      res.send(await serializeBuildSummary({ build, project }, req.ctx.query));
    },
  );
};
