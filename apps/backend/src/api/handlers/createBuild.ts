import { SnapshotContentTypeSchema } from "@argos/schemas/content-type";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import type { AuthProjectPayload } from "@/auth/payload";
import { job as buildJob } from "@/build";
import { createBuild as createBuildService } from "@/build/createBuild";
import { finalizeBuild } from "@/build/finalizeBuild";
import config from "@/config";
import { Build } from "@/database/models/Build";
import { Project } from "@/database/models/Project";
import { getUnknownFileKeys } from "@/database/services/file";
import logger from "@/logger";
import {
  signChecksumPost,
  UPLOAD_EXPIRES_IN_SECONDS,
} from "@/storage/checksum-post";
import { getS3Client } from "@/storage/s3";
import { getSignedObjectUrl } from "@/storage/signed-url";
import { boom } from "@/util/error";
import { redisLock } from "@/util/redis";

import { assertAuthCanWriteBuild } from "../auth/build";
import { assertAuthPrHeadCommit } from "../auth/pr-head-commit";
import { assertAuthAttributes, resolveAuthProject } from "../auth/project";
import { BuildSchema, serializeBuild } from "../schema/primitives/build";
import {
  GitBranchSchema,
  GitCommitShaSchema,
  GitPRNumberSchema,
} from "../schema/primitives/git";
import { TokenProjectPath } from "../schema/primitives/project";
import {
  Sha256HashSchema,
  UniqueSha256HashArraySchema,
} from "../schema/primitives/sha";
import {
  conflict,
  forbidden,
  invalidParameters,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { projectTokenAuth } from "../security";
import { CreateAPIHandler } from "../util";

/**
 * Maximum size (in bytes) accepted for an uploaded snapshot or trace file. The
 * limit is enforced by S3 itself for the secure POST upload path. The legacy
 * PUT upload path is kept for backward compatibility and does not enforce this
 * policy.
 */
const MAX_UPLOAD_FILE_BYTES = 50 * 1024 * 1024;

/**
 * Content type of Playwright trace files. Hard-coded because the SDK always
 * uploads traces as ZIP archives.
 */
const PLAYWRIGHT_TRACE_CONTENT_TYPE = "application/zip";

/**
 * `Deprecation` header (RFC 9745) of a response to the legacy PUT upload path:
 * the day `@argos-ci/core` 6.1.0 moved to POST uploads.
 */
const LEGACY_UPLOAD_DEPRECATION = `@${new Date("2026-05-28T00:00:00Z").getTime() / 1000}`;

/**
 * Maximum number of screenshots that can be registered in a single
 * (non-parallel) build. Larger test suites must use parallel mode to split the
 * screenshots across several builds.
 */
const MAX_SCREENSHOTS_PER_BUILD = 5000;

const tooManyScreenshotsMessage =
  `A build cannot contain more than ${MAX_SCREENSHOTS_PER_BUILD} screenshots. ` +
  `Use parallel mode to split a larger test suite across several builds.`;

const tooManyTracesMessage =
  `A build cannot contain more than ${MAX_SCREENSHOTS_PER_BUILD} Playwright traces. ` +
  `Use parallel mode to split a larger test suite across several builds.`;

const withinScreenshotLimit = (items: unknown[]) =>
  items.length <= MAX_SCREENSHOTS_PER_BUILD;

const CommonRequestBodySchema = z.object({
  project: TokenProjectPath,
  commit: GitCommitShaSchema.meta({
    description: "The commit the build is running on",
  }),
  branch: GitBranchSchema.meta({
    description: "The branch the build is running on",
  }),
  pwTraceKeys: UniqueSha256HashArraySchema.refine(withinScreenshotLimit, {
    message: tooManyTracesMessage,
  })
    .optional()
    .meta({
      description: "Keys of Playwright trace files",
    }),
  name: z.string().nullish().meta({
    description: "The name of the build (for multi-build setups)",
  }),
  parallel: z.boolean().nullish().meta({
    description: "Whether to run the build in parallel",
  }),
  parallelNonce: z.string().nullish().meta({
    description: "A unique nonce for the parallel build",
  }),
  prNumber: GitPRNumberSchema.nullish().meta({
    description: "The pull request number",
  }),
  prHeadCommit: GitCommitShaSchema.nullish().meta({
    description: "The head commit of the pull request",
  }),
  commitDetails: z
    .object({
      sha: GitCommitShaSchema.meta({
        description:
          "The commit described: `prHeadCommit` when it is set, `commit` otherwise",
      }),
      title: z.string().meta({
        description: "The first line of the commit message",
      }),
      authorName: z.string().nullish().meta({
        description: "The name of the commit author",
      }),
      authorEmail: z.string().nullish().meta({
        description:
          "The email of the commit author, used to show their Argos avatar. Never displayed.",
      }),
    })
    .nullish()
    .meta({
      description:
        "The title and author of the commit, shown in build notifications",
    }),
  // To avoid breaking change, we keep referenceCommit instead of baseCommit
  referenceCommit: GitCommitShaSchema.nullish().meta({
    description: "The commit to use as a reference for the build",
  }),
  // To avoid breaking change, we keep referenceBranch instead of baseBranch
  referenceBranch: z.string().nullish().meta({
    description: "The branch to use as a reference for the build",
  }),
  parentCommits: z.array(GitCommitShaSchema).nullish().meta({
    description: "The parent commits of the build",
  }),
  mode: z.enum(["ci", "monitoring"]).nullish().meta({
    description: "The mode in which the build is running",
  }),
  ciProvider: z.string().nullish().meta({
    description: "The CI provider being used",
  }),
  argosSdk: z.string().nullish().meta({
    description: "The version of the Argos SDK being used",
  }),
  runId: z.string().nullish().meta({
    description: "The ID of the current run",
  }),
  runAttempt: z.number().int().min(1).nullish().meta({
    description: "The attempt number of the current run",
  }),
  skipped: z.boolean().nullish().meta({
    description:
      "Whether the build was skipped, not comparing anything and always succeeding",
  }),
  mergeQueue: z.boolean().nullish().meta({
    description: "Whether the build has been created in a merge queue",
  }),
  mergeQueuePrNumbers: z.array(GitPRNumberSchema).min(1).nullish().meta({
    description:
      "Pull request numbers aggregated by the merge queue build. Requires `mergeQueue` to be `true` and a project linked to a GitHub repository.",
  }),
  subset: z
    .boolean()
    .nullish()
    .meta({
      description:
        "Indicates whether this build contains only a subset of screenshots.\n" +
        "This is useful when a build is created from an incomplete test suite where some tests are skipped.",
    }),
});

const ScreenshotUploadRequestSchema = z
  .object({
    key: Sha256HashSchema,
    contentType: SnapshotContentTypeSchema,
  })
  .meta({
    description: "Screenshot file to upload",
    id: "ScreenshotUploadRequest",
  });

type ScreenshotUploadRequest = z.infer<typeof ScreenshotUploadRequestSchema>;

const UniqueScreenshotUploadsSchema = z
  .array(ScreenshotUploadRequestSchema)
  // Not `.max()`: since zod 4.6.6 a failed size bound aborts the union branch,
  // and the request is rejected with a bare "Invalid input" (colinhacks/zod#6659).
  .refine(withinScreenshotLimit, { message: tooManyScreenshotsMessage })
  .refine(
    (items) => new Set(items.map((item) => item.key)).size === items.length,
    { message: "Must be an array of uploads with unique keys" },
  );

const LegacyUploadRequestSchema = z.object({
  screenshotKeys: UniqueSha256HashArraySchema.refine(withinScreenshotLimit, {
    message: tooManyScreenshotsMessage,
  }).meta({
    deprecated: true,
    description:
      "Deprecated. Use `screenshots` instead. Keys of screenshot files, each answered with a `putUrl`.",
  }),
  screenshots: z.undefined().optional(),
});

const SecureUploadRequestSchema = z.object({
  screenshots: UniqueScreenshotUploadsSchema.meta({
    description: "Screenshot files to upload",
  }),
  screenshotKeys: z.undefined().optional(),
});

const RequestBodySchema = CommonRequestBodySchema.and(
  z.union([LegacyUploadRequestSchema, SecureUploadRequestSchema]),
);

type RequestBody = z.infer<typeof RequestBodySchema>;

const LegacyUploadSchema = z.object({
  key: z.string(),
  putUrl: z.url().meta({
    deprecated: true,
    description: "Deprecated. Use postUrl and fields instead.",
  }),
});

const SecureUploadSchema = z.object({
  key: z.string(),
  postUrl: z.url(),
  fields: z.record(z.string(), z.string()),
});

const UploadSchema = z.union([LegacyUploadSchema, SecureUploadSchema]);

type LegacyUpload = z.infer<typeof LegacyUploadSchema>;
type SecureUpload = z.infer<typeof SecureUploadSchema>;
type Upload = z.infer<typeof UploadSchema>;

const ResponseSchema = z.object({
  build: BuildSchema,
  screenshots: z.array(UploadSchema),
  pwTraces: z.array(UploadSchema),
});

export const createBuildOperation = {
  operationId: "createBuild",
  summary: "Create a build",
  description:
    "Create a build and receive signed upload targets for its screenshots and Playwright traces. The response lists, for every file Argos doesn't already have, a secure `postUrl` with `fields` (or a legacy `putUrl`) to upload it to. Supports single and parallel builds.",
  tags: ["Builds"],
  security: projectTokenAuth(["builds:write"]),
  requestBody: {
    content: {
      "application/json": {
        schema: RequestBodySchema,
      },
    },
  },
  responses: {
    "201": {
      description: "Result of build creation",
      content: {
        "application/json": {
          schema: ResponseSchema,
        },
      },
    },
    "401": unauthorized,
    "403": forbidden,
    "409": conflict,
    "400": invalidParameters,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const createBuild: CreateAPIHandler = ({ post }) => {
  return post("/builds", async (req, res) => {
    const auth = await req.ctx.auth();
    assertAuthAttributes(auth, { sha: req.ctx.body.commit });

    const ctx = {
      auth,
      body: req.ctx.body,
      project: await resolveAuthProject(auth, req.ctx.body.project),
    } satisfies BuildContext;

    // S3 can't bind a presigned PUT to the SHA-256 its key declares, so this
    // path is deprecated. The log counts the clients still on it.
    if (!isSecureBuildRequest(ctx.body)) {
      res.set("Deprecation", LEGACY_UPLOAD_DEPRECATION);
      logger.info(
        {
          accountId: ctx.project.accountId,
          projectId: ctx.project.id,
          authSource: auth.source,
          argosSdk: ctx.body.argosSdk,
          userAgent: req.get("user-agent"),
          screenshotKeyCount: ctx.body.screenshotKeys.length,
          pwTraceKeyCount: ctx.body.pwTraceKeys?.length ?? 0,
        },
        "Legacy upload requested",
      );
    }

    await assertAuthPrHeadCommit(auth, {
      project: ctx.project,
      prHeadCommit: ctx.body.prHeadCommit,
    });

    const { build, screenshots, pwTraces } = await (async () => {
      if (ctx.body.parallel) {
        return handleCreateParallel(ctx);
      } else {
        return handleCreateSingle(ctx);
      }
    })();

    res.status(201).send({
      build: await serializeBuild(build),
      screenshots,
      pwTraces,
    });
  });
};

type BuildContext = {
  auth: AuthProjectPayload;
  body: RequestBody;
  project: Project;
};

/**
 * Get legacy signed PUT URLs for unknown file keys.
 */
async function getLegacyUploads(keys: string[]): Promise<LegacyUpload[]> {
  const unknownKeys = await getUnknownFileKeys(keys);
  const s3 = getS3Client();
  const screenshotsBucket = config.get("s3.screenshotsBucket");
  return Promise.all(
    unknownKeys.map(async (key) => {
      const putUrl = await getSignedObjectUrl({
        s3,
        Key: key,
        Bucket: screenshotsBucket,
        expiresIn: UPLOAD_EXPIRES_IN_SECONDS,
        method: "PUT",
      });
      return { key, putUrl };
    }),
  );
}

/**
 * Get secure presigned POST policies for unknown file keys.
 *
 * A key is the SHA-256 of its bytes, and S3 refuses a body that doesn't hash
 * to it. Keys are shared by every project, so without that check the first
 * project to upload a key would decide the bytes behind everyone else's
 * screenshot with that key.
 */
async function getSecureUploads(
  items: {
    key: string;
    contentType: string;
  }[],
): Promise<SecureUpload[]> {
  const unknownKeys = new Set(
    await getUnknownFileKeys(items.map((item) => item.key)),
  );
  const unknownItems = items.filter((item) => unknownKeys.has(item.key));
  const s3 = getS3Client();
  const screenshotsBucket = config.get("s3.screenshotsBucket");
  return Promise.all(
    unknownItems.map(async (item) => {
      const { url, fields } = await signChecksumPost({
        s3,
        Bucket: screenshotsBucket,
        Key: item.key,
        sha256: item.key,
        contentType: item.contentType,
        minBytes: 1,
        maxBytes: MAX_UPLOAD_FILE_BYTES,
      });
      return { key: item.key, postUrl: url, fields };
    }),
  );
}

function isSecureBuildRequest(
  body: RequestBody,
): body is RequestBody & { screenshots: ScreenshotUploadRequest[] } {
  return "screenshots" in body && Array.isArray(body.screenshots);
}

/**
 * Get screenshots and pw traces from the request body.
 */
async function getScreenshotAndPwTraces(body: RequestBody): Promise<{
  screenshots: Upload[];
  pwTraces: Upload[];
}> {
  if (isSecureBuildRequest(body)) {
    const [screenshots, pwTraces] = await Promise.all([
      getSecureUploads(body.screenshots),
      getSecureUploads(
        (body.pwTraceKeys ?? []).map((key) => ({
          key,
          contentType: PLAYWRIGHT_TRACE_CONTENT_TYPE,
        })),
      ),
    ]);
    return { screenshots, pwTraces };
  }

  const [screenshots, pwTraces] = await Promise.all([
    getLegacyUploads(body.screenshotKeys),
    getLegacyUploads(body.pwTraceKeys ?? []),
  ]);
  return { screenshots, pwTraces };
}

/**
 * Get the build name.
 */
function getBuildName(name: string | null | undefined): string {
  return name || "default";
}

type CreateResult = {
  build: Build;
  screenshots: Upload[];
  pwTraces: Upload[];
};

/**
 * Create and finalize a skipped build.
 */
async function createSkippedBuild(ctx: BuildContext): Promise<Build> {
  const build = await createBuildFromRequest(ctx);
  await finalizeBuild({
    build,
    metadata: null,
    screenshotCount: { all: 0, storybook: 0 },
  });
  await buildJob.push(build.id);
  return build;
}

/**
 * Handle creating a single build.
 */
async function handleCreateSingle(ctx: BuildContext): Promise<CreateResult> {
  const { screenshots, pwTraces } = await getScreenshotAndPwTraces(ctx.body);
  const build = ctx.body.skipped
    ? await createSkippedBuild(ctx)
    : await createBuildFromRequest(ctx);
  return { build, screenshots, pwTraces };
}

/**
 * Handle creating a parallel build.
 */
async function handleCreateParallel(ctx: BuildContext): Promise<CreateResult> {
  const { body, project } = ctx;

  if (!body.parallelNonce) {
    throw boom(400, "`parallelNonce` is required when `parallel` is `true`");
  }

  const { screenshots, pwTraces } = await getScreenshotAndPwTraces(body);
  const buildName = getBuildName(body.name);
  const { parallelNonce } = body;

  const build = await redisLock.acquire(
    [
      "create-build-parallel",
      project.id,
      body.commit,
      buildName,
      parallelNonce,
    ],
    async () => {
      const existingBuild = await Build.query()
        .withGraphFetched("compareScreenshotBucket")
        .findOne({
          "builds.projectId": project.id,
          externalId: parallelNonce,
          name: buildName,
        });

      if (existingBuild) {
        assertAuthCanWriteBuild(ctx.auth, existingBuild);
      }

      if (ctx.body.skipped) {
        if (existingBuild) {
          return existingBuild;
        }
        return createSkippedBuild(ctx);
      }

      if (existingBuild) {
        if (existingBuild.compareScreenshotBucket.complete) {
          throw boom(409, `Build already finalized`);
        }

        return existingBuild;
      }

      return createBuildFromRequest(ctx);
    },
    { timeout: 40_000 }, // 40 seconds
  );

  return { build, screenshots, pwTraces };
}

/**
 * Create a build from the request body.
 */
async function createBuildFromRequest(ctx: BuildContext) {
  const { body, project } = ctx;
  return createBuildService({
    project,
    authSource: ctx.auth.source,
    buildName: body.name ?? null,
    commit: body.commit,
    branch: body.branch,
    mode: body.mode ?? null,
    parallel:
      body.parallel && body.parallelNonce
        ? { nonce: body.parallelNonce }
        : null,
    prNumber: body.prNumber ?? null,
    prHeadCommit: body.prHeadCommit ?? null,
    baseCommit: body.referenceCommit ?? null,
    parentCommits: body.parentCommits ?? null,
    baseBranch: body.referenceBranch ?? null,
    runId: body.runId ?? null,
    runAttempt: body.runAttempt ?? null,
    ciProvider: body.ciProvider ?? null,
    argosSdk: body.argosSdk ?? null,
    skipped: body.skipped ?? false,
    mergeQueue: body.mergeQueue ?? false,
    mergeQueuePrNumbers: body.mergeQueuePrNumbers ?? null,
    subset: body.subset ?? false,
    commitDetails: body.commitDetails ?? null,
  });
}
