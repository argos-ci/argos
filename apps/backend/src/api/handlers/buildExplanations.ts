import { invariant } from "@argos/util/invariant";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { resolveRequestAgentId } from "@/agent/request";
import type { AuthOAuthPayload, AuthPATPayload } from "@/auth/payload";
import { getBuildExplanations } from "@/change-explanation/list";
import {
  createChangeExplanation,
  deleteChangeExplanation,
  updateChangeExplanation,
} from "@/change-explanation/write";
import { ChangeExplanation, type Build } from "@/database/models";
import { isValidPgBigInt } from "@/database/util/biginteger";
import { boom } from "@/util/error";

import {
  loadBuildForAuth,
  VIEW_BUILD_ACCESS,
  type BuildRouteParams,
} from "../auth/build";
import { BuildNumber } from "../schema/primitives/build";
import {
  BuildExplanationSchema,
  ExplanationReasonSchema,
  ExplanationVerdictSchema,
  serializeBuildExplanation,
  serializeBuildExplanations,
} from "../schema/primitives/buildExplanation";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import { accessErrorResponses } from "../schema/util/error";
import { anyTokenOrOAuthAuth, patOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const BuildPathSchema = z.object({
  owner: AccountSlug,
  project: ProjectName,
  buildNumber: BuildNumber,
});

const ExplanationPathSchema = BuildPathSchema.extend({
  explanationId: z.string().meta({ description: "ID of the explanation" }),
});

const ScreenshotDiffIdsSchema = z.array(z.string()).min(1).max(1000).meta({
  description:
    "Ids of the diffs it covers, from `listBuildDiffs`. Only added, changed and removed snapshots can be explained. An ARIA snapshot attached to a screenshot counts as that screenshot.",
});

const explanationContent = {
  "application/json": { schema: BuildExplanationSchema },
};

export const listBuildExplanationsOperation = {
  operationId: "listBuildExplanations",
  summary: "List the explanations of a build's changes",
  description:
    "List why the changes of a build happened, as agents and people explained them, the unexpected and unsure ones first. An explanation written on an earlier build of the branch is included for the changes that are identical in this one.",
  tags: ["Reviews"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: { path: BuildPathSchema },
  responses: {
    "200": {
      description: "The explanations and the changes they leave out",
      content: {
        "application/json": {
          schema: z.object({
            explanations: z.array(BuildExplanationSchema),
            unexplainedScreenshotDiffIds: z.array(z.string()).meta({
              description:
                "Ids of the changes to review that no explanation covers. Empty when the build has no explanations.",
            }),
          }),
        },
      },
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

export const createBuildExplanationOperation = {
  operationId: "createBuildExplanation",
  summary: "Explain changes of a build",
  description:
    "Explain why one or more changes of a build happened. The reviewer reads it next to each diff it covers and can approve those together. Write one explanation per cause and cover every change it accounts for. An explanation approves nothing: it is evidence for the person who decides.",
  tags: ["Reviews"],
  security: patOrOAuthAuth(["comments:write"]),
  requestParams: { path: BuildPathSchema },
  requestBody: {
    required: true,
    content: {
      "application/json": {
        schema: z.object({
          verdict: ExplanationVerdictSchema,
          reason: ExplanationReasonSchema,
          screenshotDiffIds: ScreenshotDiffIdsSchema,
        }),
      },
    },
  },
  responses: {
    "201": {
      description: "The created explanation",
      content: explanationContent,
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

export const updateBuildExplanationOperation = {
  operationId: "updateBuildExplanation",
  summary: "Update an explanation of a build's changes",
  description:
    "Change the verdict, the reason or the diffs an explanation covers. Fields left out keep their value. Only its author can update it, on the build it was written on.",
  tags: ["Reviews"],
  security: patOrOAuthAuth(["comments:write"]),
  requestParams: { path: ExplanationPathSchema },
  requestBody: {
    required: true,
    content: {
      "application/json": {
        schema: z.object({
          verdict: ExplanationVerdictSchema.optional(),
          reason: ExplanationReasonSchema.optional(),
          screenshotDiffIds: ScreenshotDiffIdsSchema.optional(),
        }),
      },
    },
  },
  responses: {
    "200": {
      description: "The updated explanation",
      content: explanationContent,
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

export const deleteBuildExplanationOperation = {
  operationId: "deleteBuildExplanation",
  summary: "Delete an explanation of a build's changes",
  description:
    "Delete an explanation. Only its author can delete it, on the build it was written on.",
  tags: ["Reviews"],
  security: patOrOAuthAuth(["comments:write"]),
  requestParams: { path: ExplanationPathSchema },
  responses: {
    "200": {
      description: "The deleted explanation",
      content: explanationContent,
    },
    ...accessErrorResponses,
  },
} satisfies ZodOpenApiOperationObject;

const EXPLAIN_BUILD_ACCESS = {
  permission: "review",
  message: "You do not have permission to explain the changes of this build",
} as const;

/** Load an explanation of the routed build that the caller may write to. */
async function loadWritableExplanation(
  authPromise: Promise<AuthPATPayload | AuthOAuthPayload>,
  params: BuildRouteParams & { explanationId: string },
): Promise<{ build: Build; explanation: ChangeExplanation }> {
  const { auth, build } = await loadBuildForAuth(
    authPromise,
    params,
    EXPLAIN_BUILD_ACCESS,
  );
  const explanation = isValidPgBigInt(params.explanationId)
    ? await ChangeExplanation.query().findOne({
        id: params.explanationId,
        buildId: build.id,
      })
    : null;
  if (!explanation) {
    throw boom(404, "Explanation not found");
  }
  if (explanation.userId !== auth.user.id) {
    throw boom(403, "Only the author of an explanation can change it");
  }
  return { build, explanation };
}

export const buildExplanations: CreateAPIHandler = ({
  get,
  post,
  patch,
  delete: del,
}) => {
  get(
    "/projects/{owner}/{project}/builds/{buildNumber}/explanations",
    async (req, res) => {
      const { build } = await loadBuildForAuth(
        req.ctx.auth(),
        req.ctx.params,
        VIEW_BUILD_ACCESS,
      );
      const compareBucket = await build.$relatedQuery(
        "compareScreenshotBucket",
      );
      invariant(compareBucket, "Build without a compare screenshot bucket");
      const { items, unexplainedDiffIds } = await getBuildExplanations({
        build,
        compareBucket,
      });
      res.send({
        explanations: await serializeBuildExplanations(items),
        unexplainedScreenshotDiffIds: unexplainedDiffIds,
      });
    },
  );

  post(
    "/projects/{owner}/{project}/builds/{buildNumber}/explanations",
    async (req, res) => {
      const { auth, build } = await loadBuildForAuth(
        req.ctx.auth(),
        req.ctx.params,
        EXPLAIN_BUILD_ACCESS,
      );
      const explanation = await createChangeExplanation({
        build,
        userId: auth.user.id,
        agent: resolveRequestAgentId(req, auth),
        ...req.ctx.body,
      });
      res.status(201).send(await serializeBuildExplanation(explanation));
    },
  );

  patch(
    "/projects/{owner}/{project}/builds/{buildNumber}/explanations/{explanationId}",
    async (req, res) => {
      const { build, explanation } = await loadWritableExplanation(
        req.ctx.auth(),
        req.ctx.params,
      );
      const updated = await updateChangeExplanation({
        build,
        explanation,
        ...req.ctx.body,
      });
      res.send(await serializeBuildExplanation(updated));
    },
  );

  del(
    "/projects/{owner}/{project}/builds/{buildNumber}/explanations/{explanationId}",
    async (req, res) => {
      const { build, explanation } = await loadWritableExplanation(
        req.ctx.auth(),
        req.ctx.params,
      );
      const deleted = await deleteChangeExplanation({ build, explanation });
      res.send(await serializeBuildExplanation(deleted));
    },
  );
};
