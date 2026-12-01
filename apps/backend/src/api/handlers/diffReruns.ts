import { DiffConfigSchema, type DiffConfig } from "@argos/schemas/diff";
import { invariant } from "@argos/util/invariant";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import { Build, DiffRerun } from "@/database/models";
import { isValidPgBigInt } from "@/database/util/biginteger";
import { diffRerunJob } from "@/diff-rerun/job";
import { MAX_DIFF_RERUN_SCREENSHOTS } from "@/diff-rerun/rerun";
import { boom } from "@/util/error";

import { loadBuildForAuth } from "../auth/build";
import type { ProjectAccess } from "../auth/project";
import { BuildNumber } from "../schema/primitives/build";
import {
  DiffRerunSchema,
  serializeDiffRerun,
} from "../schema/primitives/diff-rerun";
import { AccountSlug, ProjectName } from "../schema/primitives/project";
import {
  conflict,
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  tooManyRequests,
  unauthorized,
} from "../schema/util/error";
import { anyTokenOrOAuthAuth } from "../security";
import { CreateAPIHandler } from "../util";

/**
 * Reruns cost a worker's time, so a public project's visitors don't get to
 * start them: only its team and its project tokens.
 */
const RERUN_ACCESS: ProjectAccess = {
  permission: "review",
  message: "You do not have permission to rerun this build's comparisons",
};

/** Reruns a project may have waiting or running at once. */
const MAX_RUNNING_RERUNS_PER_PROJECT = 3;

/**
 * A rerun still pending after this long is stuck, and no longer holds a slot.
 */
const RUNNING_RERUN_MAX_AGE_MS = 3600 * 1000;

const MAX_WAIT_SECONDS = 20;

const BuildParams = z.object({
  owner: AccountSlug,
  project: ProjectName,
  buildNumber: BuildNumber,
});

const WaitQuery = z.object({
  wait: z
    .string()
    .optional()
    .transform((value) =>
      z.coerce
        .number()
        .int()
        .min(0)
        .max(MAX_WAIT_SECONDS)
        .default(MAX_WAIT_SECONDS)
        .parse(value),
    )
    .meta({
      description: `Seconds to wait for the rerun to complete before answering, from 0 to ${MAX_WAIT_SECONDS}. Defaults to ${MAX_WAIT_SECONDS}.`,
    }),
});

const CreateDiffRerunBody = z.object({
  diff: DiffConfigSchema.meta({
    description:
      "The diff settings to compare with: a preset name or custom detectors. They apply to every snapshot of the build, including those whose SDK set their own.",
  }),
});

const diffRerunResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: DiffRerunSchema } },
});

export const createDiffRerunOperation = {
  operationId: "createDiffRerun",
  summary: "Rerun a build's comparisons with other diff settings",
  description: `Compare a build's snapshots again with other diff settings, to see which would start or stop being reported as changed. The build, its diffs and its review stay as they are. Only snapshots whose image differs from its baseline are compared, changes first, up to ${MAX_DIFF_RERUN_SCREENSHOTS}. Asking again with the same settings returns the same rerun. The response waits for the rerun to complete, up to \`wait\` seconds: until then, get it again.`,
  tags: ["Builds"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: { path: BuildParams, query: WaitQuery },
  requestBody: {
    required: true,
    content: { "application/json": { schema: CreateDiffRerunBody } },
  },
  responses: {
    "200": diffRerunResponse("The rerun these settings already have"),
    "201": diffRerunResponse("The rerun just started"),
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "409": conflict,
    "429": tooManyRequests,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const getDiffRerunOperation = {
  operationId: "getDiffRerun",
  summary: "Get a rerun of a build's comparisons",
  description:
    "Get a rerun started with `createDiffRerun`. The response waits for the rerun to complete, up to `wait` seconds.",
  tags: ["Builds"],
  security: anyTokenOrOAuthAuth(["projects:read"]),
  requestParams: {
    path: BuildParams.extend({
      rerunId: z.string().meta({ description: "The rerun's ID" }),
    }),
    query: WaitQuery,
  },
  responses: {
    "200": diffRerunResponse("The rerun"),
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "404": notFound,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

function assertBuildCompared(build: Build) {
  if (build.jobStatus === "error" || build.jobStatus === "aborted") {
    throw boom(409, "This build failed, so it has no comparisons to rerun.");
  }
  if (!build.conclusion) {
    throw boom(
      409,
      "This build is still comparing its snapshots. Try again once it completes.",
    );
  }
}

async function assertRerunSlotFree(projectId: string) {
  const running = await DiffRerun.query()
    .joinRelated("build")
    .where("build.projectId", projectId)
    .whereIn("diff_reruns.jobStatus", ["pending", "progress"])
    .where(
      "diff_reruns.createdAt",
      ">",
      new Date(Date.now() - RUNNING_RERUN_MAX_AGE_MS).toISOString(),
    )
    .resultSize();
  if (running >= MAX_RUNNING_RERUNS_PER_PROJECT) {
    throw boom(
      429,
      `This project already has ${MAX_RUNNING_RERUNS_PER_PROJECT} reruns in progress. Try again once one completes.`,
    );
  }
}

/**
 * The rerun of a build with these settings, created and queued when there is
 * none yet, queued again when the last one failed.
 */
async function getOrCreateRerun(
  build: Build,
  diffConfig: DiffConfig,
): Promise<{ rerun: DiffRerun; created: boolean }> {
  // Compared as JSON: a preset is a string, custom settings an object.
  const identity = {
    buildId: build.id,
    diffConfig: DiffRerun.raw("?::jsonb", [JSON.stringify(diffConfig)]),
  };
  const existing = await DiffRerun.query().findOne(identity);
  if (existing) {
    if (existing.jobStatus !== "error" && existing.jobStatus !== "aborted") {
      return { rerun: existing, created: false };
    }
    await assertRerunSlotFree(build.projectId);
    const requeued = await existing
      .$query()
      .patchAndFetch({ jobStatus: "pending", result: null });
    await diffRerunJob.push(requeued.id);
    return { rerun: requeued, created: false };
  }

  await assertRerunSlotFree(build.projectId);
  const [inserted] = await DiffRerun.query()
    .insert([{ buildId: build.id, diffConfig, jobStatus: "pending" as const }])
    .onConflict(["buildId", "diffConfig"])
    .ignore()
    .returning("*");
  if (!inserted) {
    const raced = await DiffRerun.query().findOne(identity);
    invariant(raced, "the settings were taken, so a rerun exists for them");
    return { rerun: raced, created: false };
  }
  await diffRerunJob.push(inserted.id);
  return { rerun: inserted, created: true };
}

async function waitForRerun(rerun: DiffRerun, wait: number) {
  if (wait === 0) {
    return rerun;
  }
  const settled = await diffRerunJob.findSettled(
    { id: rerun.id },
    { timeout: wait * 1000 },
  );
  invariant(settled, "a rerun is only deleted with its build");
  return settled;
}

export const createDiffRerun: CreateAPIHandler = ({ post }) => {
  return post(
    "/projects/{owner}/{project}/builds/{buildNumber}/diff-reruns",
    async (req, res) => {
      const { params, query, body } = req.ctx;
      const { build } = await loadBuildForAuth(
        req.ctx.auth(),
        params,
        RERUN_ACCESS,
      );
      assertBuildCompared(build);
      const { rerun, created } = await getOrCreateRerun(build, body.diff);
      const settled = await waitForRerun(rerun, query.wait);
      res.status(created ? 201 : 200).send(serializeDiffRerun(settled));
    },
  );
};

export const getDiffRerun: CreateAPIHandler = ({ get }) => {
  return get(
    "/projects/{owner}/{project}/builds/{buildNumber}/diff-reruns/{rerunId}",
    async (req, res) => {
      const { params, query } = req.ctx;
      const { build } = await loadBuildForAuth(
        req.ctx.auth(),
        params,
        RERUN_ACCESS,
      );
      const rerun = isValidPgBigInt(params.rerunId)
        ? await DiffRerun.query().findOne({
            id: params.rerunId,
            buildId: build.id,
          })
        : undefined;
      if (!rerun) {
        throw boom(404, "Not found");
      }
      res.send(serializeDiffRerun(await waitForRerun(rerun, query.wait)));
    },
  );
};
