import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import {
  resolveTest as resolveTestService,
  unresolveTest as unresolveTestService,
} from "@/test-resolution/resolve";

import type { ProjectAccess } from "../auth/project";
import { loadTestForAuth } from "../auth/test";
import { GitCommitShaSchema } from "../schema/primitives/git";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import { TestId } from "../schema/primitives/test";
import {
  serializeTestResolution,
  TestResolutionSchema,
} from "../schema/primitives/test-resolution";
import {
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { patOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

const TestPathSchema = z.object({
  owner: AccountSlug,
  project: ProjectName,
  testId: TestId,
});

const RESOLVE_TEST_ACCESS: ProjectAccess = {
  permission: "review",
  message: "You do not have permission to resolve this test",
};

const commonResponses = {
  "400": invalidParameters,
  "401": unauthorized,
  "403": forbidden,
  "404": notFound,
  "500": serverError,
} satisfies Partial<ZodOpenApiOperationObject["responses"]>;

export const resolveTestOperation = {
  operationId: "resolveTest",
  summary: "Resolve a test",
  description:
    "Mark a flaky test as fixed. When a later reference build containing the fix captures one of its recurring changes again, or the test keeps changing as often as before the fix, Argos marks the test as regressed and notifies the users following it. You start following it. Pass the commit carrying the fix so builds that don't contain it yet can't regress the test; without one, any reference build from now on can. Resolving again replaces the previous resolution. A merged pull request whose description says `Fixes <test id>` resolves the test in its merge commit.",
  tags: ["Tests"],
  security: patOrOAuthAuth(["reviews:write"]),
  requestParams: { path: TestPathSchema },
  requestBody: {
    required: false,
    content: {
      "application/json": {
        schema: z.object({
          commit: GitCommitShaSchema.nullish().meta({
            description:
              "The commit carrying the fix, usually the merge commit of the pull request that fixed it. Omit it to resolve the test from now on.",
          }),
        }),
      },
    },
  },
  responses: {
    "200": {
      description: "The test's resolution",
      content: { "application/json": { schema: TestResolutionSchema } },
    },
    ...commonResponses,
  },
} satisfies ZodOpenApiOperationObject;

export const resolveTest: CreateAPIHandler = ({ post }) => {
  post(
    "/projects/{owner}/{project}/tests/{testId}/resolve",
    async (req, res) => {
      const { auth, test } = await loadTestForAuth(
        req.ctx.auth(),
        req.ctx.params,
        RESOLVE_TEST_ACCESS,
      );
      const resolution = await resolveTestService({
        test,
        userId: auth.user.id,
        actor: auth,
        commit: req.ctx.body.commit ?? null,
        pullRequest: null,
      });
      res.send(await serializeTestResolution(resolution));
    },
  );
};

export const unresolveTestOperation = {
  operationId: "unresolveTest",
  summary: "Unresolve a test",
  description:
    "Mark a test as not fixed: Argos stops watching it for regressions. Does nothing when the test is not resolved.",
  tags: ["Tests"],
  security: patOrOAuthAuth(["reviews:write"]),
  requestParams: { path: TestPathSchema },
  responses: {
    "200": {
      description: "The test's resolution, now unresolved",
      content: { "application/json": { schema: TestResolutionSchema } },
    },
    ...commonResponses,
  },
} satisfies ZodOpenApiOperationObject;

export const unresolveTest: CreateAPIHandler = ({ post }) => {
  post(
    "/projects/{owner}/{project}/tests/{testId}/unresolve",
    async (req, res) => {
      const { auth, test } = await loadTestForAuth(
        req.ctx.auth(),
        req.ctx.params,
        RESOLVE_TEST_ACCESS,
      );
      await unresolveTestService({ test, actor: auth });
      res.send(await serializeTestResolution(null));
    },
  );
};
