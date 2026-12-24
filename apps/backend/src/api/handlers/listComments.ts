import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { getVisibleTargetComments } from "@/comment/getVisibleComments";

import {
  assertCommentTargetPermission,
  COMMENT_TARGET_NOUNS,
  loadCommentTargetForUserAuth,
  type CommentAuth,
  type CommentRouteParams,
} from "../auth/comment";
import { BuildNumber } from "../schema/primitives/build";
import {
  CommentSchema,
  serializeComments,
  type CommentPayload,
} from "../schema/primitives/comment";
import { MediaId } from "../schema/primitives/media";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import { TestId } from "../schema/primitives/test";
import { accessErrorResponses } from "../schema/util/error";
import { patOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const responses = {
  "200": {
    description:
      "Comments, oldest first. Replies carry a threadId pointing at their root comment.",
    content: {
      "application/json": {
        schema: z.array(CommentSchema),
      },
    },
  },
  ...accessErrorResponses,
};

export const listBuildCommentsOperation = {
  operationId: "listBuildComments",
  summary: "List the comments on a build",
  description: "List the comments on a build.",
  tags: ["Comments"],
  security: patOrOAuthAuth(["comments:read"]),
  requestParams: {
    path: z.object({
      owner: AccountSlug,
      project: ProjectName,
      buildNumber: BuildNumber,
    }),
  },
  responses,
} satisfies ZodOpenApiOperationObject;

export const listTestCommentsOperation = {
  operationId: "listTestComments",
  summary: "List the comments on a snapshot test",
  description: "List the comments on a snapshot test.",
  tags: ["Comments"],
  security: patOrOAuthAuth(["comments:read"]),
  requestParams: {
    path: z.object({
      owner: AccountSlug,
      project: ProjectName,
      testId: TestId,
    }),
  },
  responses,
} satisfies ZodOpenApiOperationObject;

export const listMediaCommentsOperation = {
  operationId: "listMediaComments",
  summary: "List the comments on a media",
  description:
    "List the comments on an uploaded media, oldest first. A comment may carry an `anchor` pinning it to a point or an area of the image, which is how reviewers mark up an uploaded image. For the comments on a build's screenshots, use `listBuildComments`.",
  tags: ["Comments"],
  security: patOrOAuthAuth(["comments:read"]),
  requestParams: {
    path: z.object({
      mediaId: MediaId,
    }),
  },
  responses,
} satisfies ZodOpenApiOperationObject;

/** Shared by the build-, test- and media-scoped list endpoints. */
async function listTargetComments(input: {
  authPromise: Promise<CommentAuth>;
  params: CommentRouteParams;
}): Promise<CommentPayload[]> {
  const { auth, target } = await loadCommentTargetForUserAuth(
    input.authPromise,
    input.params,
  );

  await assertCommentTargetPermission({
    target,
    auth,
    permission: "view",
    message: `You do not have permission to view this ${COMMENT_TARGET_NOUNS[target.type]}`,
  });

  const comments = await getVisibleTargetComments({
    target,
    viewerUserId: auth.user.id,
  });

  return serializeComments(comments);
}

export const listComments: CreateAPIHandler = ({ get }) => {
  get(
    "/projects/{owner}/{project}/builds/{buildNumber}/comments",
    async (req, res) => {
      res.send(
        await listTargetComments({
          authPromise: req.ctx.auth(),
          params: req.ctx.params,
        }),
      );
    },
  );

  get(
    "/projects/{owner}/{project}/tests/{testId}/comments",
    async (req, res) => {
      res.send(
        await listTargetComments({
          authPromise: req.ctx.auth(),
          params: req.ctx.params,
        }),
      );
    },
  );

  get("/media/{mediaId}/comments", async (req, res) => {
    res.send(
      await listTargetComments({
        authPromise: req.ctx.auth(),
        params: req.ctx.params,
      }),
    );
  });
};
