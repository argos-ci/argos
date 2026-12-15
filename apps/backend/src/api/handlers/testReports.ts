import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { invariant } from "@argos/util/invariant";
import type { Request, Response } from "express";
import { z } from "zod";
import { ZodOpenApiOperationObject } from "zod-openapi";

import type { AuthProjectPayload } from "@/auth/payload";
import config from "@/config";
import { TestRunShard } from "@/database/models";
import { isValidPgBigInt, PG_INTEGER_MAX } from "@/database/util/biginteger";
import {
  getOrCreateTestRun,
  getOrCreateTestRunShard,
  type TestRunInput,
} from "@/test-report/create";
import { checkIsSupportedCtrfVersion } from "@/test-report/ctrf";
import { getTestDurationsJson } from "@/test-report/durations";
import { testReportJob } from "@/test-report/job";
import {
  checkReportUploaded,
  MAX_REPORT_BYTES,
  signReportUpload,
} from "@/test-report/storage";
import { boom } from "@/util/error";

import { assertAuthPrHeadCommit } from "../auth/pr-head-commit";
import {
  assertAuthAttributes,
  findAuthProject,
  resolveAuthProject,
} from "../auth/project";
import { assertAuthCanWriteUpload } from "../auth/upload";
import {
  GitBranchSchema,
  GitCommitShaSchema,
  GitPRNumberSchema,
} from "../schema/primitives/git";
import { TokenProjectPath } from "../schema/primitives/project";
import { Sha256HashSchema } from "../schema/primitives/sha";
import {
  conflict,
  forbidden,
  invalidParameters,
  notFound,
  serverError,
  unauthorized,
} from "../schema/util/error";
import { projectTokenAuth } from "../security";
import { CreateAPIHandler } from "../util";

const TestReportSchema = z
  .object({
    id: z.string(),
    testRunId: z.string().meta({
      description: "The run the report belongs to, shared by its shards",
    }),
    status: z.enum(["uploading", "processing", "complete", "error"]).meta({
      description:
        "`uploading` until finalized, `processing` while Argos reads the report, then `complete`, or `error` when the report can't be read.",
    }),
  })
  .meta({
    id: "TestReport",
    description: "The report of a test run, or of one shard of it",
  });

type TestReportStatus = z.infer<typeof TestReportSchema>["status"];

function getTestReportStatus(shard: TestRunShard): TestReportStatus {
  if (!shard.finalizedAt) {
    return "uploading";
  }
  switch (shard.jobStatus) {
    case "complete":
      return "complete";
    case "error":
    case "aborted":
      return "error";
    default:
      return "processing";
  }
}

function serializeTestReport(
  shard: TestRunShard,
): z.infer<typeof TestReportSchema> {
  return {
    id: shard.id,
    testRunId: shard.testRunId,
    status: getTestReportStatus(shard),
  };
}

/** What identifies a run and where it ran, sent by every shard. */
const TestRunBodySchema = z.object({
  project: TokenProjectPath,
  name: z.string().min(1).max(255).nullish().meta({
    description:
      "The name of the test suite, so two suites of one CI run make two runs. Defaults to `framework`.",
  }),
  framework: z.string().min(1).max(255).meta({
    description: "The test runner, such as `playwright` or `vitest`",
  }),
  commit: GitCommitShaSchema.meta({
    description: "The commit the tests ran on",
  }),
  branch: GitBranchSchema.meta({
    description: "The branch the tests ran on",
  }),
  prNumber: GitPRNumberSchema.nullish().meta({
    description: "The pull request number",
  }),
  prHeadCommit: GitCommitShaSchema.nullish().meta({
    description: "The head commit of the pull request",
  }),
  ciProvider: z.string().max(255).nullish().meta({
    description: "The CI provider being used",
  }),
  runId: z.string().max(255).nullish().meta({
    description: "The ID of the CI run",
  }),
  runAttempt: z.number().int().min(1).max(PG_INTEGER_MAX).nullish().meta({
    description: "The attempt number of the CI run",
  }),
});

const ParallelNonceSchema = z.string().min(1).max(255);
const ParallelTotalSchema = z.number().int().min(1).max(1000).meta({
  description: "How many shards the run has",
});

function getTestRunInput(
  body: z.infer<typeof TestRunBodySchema>,
  auth: AuthProjectPayload,
  parallel: TestRunInput["parallel"],
): TestRunInput {
  return {
    name: body.name ?? body.framework,
    framework: body.framework,
    commit: body.commit,
    branch: body.branch,
    prNumber: body.prNumber ?? null,
    prHeadCommit: body.prHeadCommit ?? null,
    ciProvider: body.ciProvider ?? null,
    runId: body.runId ?? null,
    runAttempt: body.runAttempt ?? null,
    authSource: auth.source,
    parallel,
  };
}

const RequestBodySchema = TestRunBodySchema.extend({
  parallel: z
    .object({
      nonce: ParallelNonceSchema.meta({
        description:
          "Shared by every shard of the run, and unique to it: include the CI run attempt. Creating a shard again with the same nonce returns it until it is finalized, so a request can be retried.",
      }),
      index: z.number().int().min(1).meta({
        description: "The shard this report comes from, starting at 1",
      }),
      total: ParallelTotalSchema,
    })
    .refine((parallel) => parallel.index <= parallel.total, {
      message: "`index` can't be greater than `total`",
    })
    .nullish()
    .meta({
      description:
        "Set when the run is split into shards, each uploading its own report. Send it with a `total` of 1 and a nonce of the run's own to make a run of one shard safe to retry.",
    }),
  report: z.object({
    format: z.literal("ctrf").meta({
      description: "The format of the report: CTRF (https://ctrf.io)",
    }),
    specVersion: z
      .string()
      .refine(checkIsSupportedCtrfVersion, {
        message: "Argos reads CTRF 0.3 reports",
      })
      .meta({ description: "The CTRF version the report follows" }),
    sha256: Sha256HashSchema.meta({
      description: "The SHA-256 of the gzipped report",
    }),
    size: z
      .number()
      .int()
      .min(1)
      .max(MAX_REPORT_BYTES)
      .meta({
        description: `The size of the gzipped report in bytes, at most ${MAX_REPORT_BYTES / 1024 / 1024} MB. Argos accepts an upload of exactly this size.`,
      }),
  }),
});

const AcceptedResponseSchema = z.object({
  accepted: z.literal(true),
  testReport: TestReportSchema,
  upload: z.object({
    postUrl: z.url().meta({
      description:
        "Upload the gzipped report with a `multipart/form-data` POST to this URL: `fields` first, then the file in a `file` field.",
    }),
    fields: z.record(z.string(), z.string()),
  }),
});

const NotAcceptedResponseSchema = z.object({
  accepted: z.literal(false),
});

export const createTestReportOperation = {
  operationId: "createTestReport",
  summary: "Create a test report",
  description:
    "Register the report of a test run, or of one of its shards, and get a signed upload for the file: a gzipped CTRF report. Finalize the report once uploaded.\n\nShards sending the same `parallel.nonce` report to one run.\n\nWhen Argos doesn't accept test reports, it answers `accepted: false` and creates nothing: skip the upload. Argos doesn't accept them from tokenless authentication: anyone can use it while a public repository's workflow runs, and reports feed the project's test statistics.",
  tags: ["Test reports"],
  security: projectTokenAuth(["builds:write"]),
  requestBody: {
    content: {
      "application/json": {
        schema: RequestBodySchema,
      },
    },
  },
  responses: {
    "200": {
      description: "Test reports are not accepted",
      content: {
        "application/json": {
          schema: NotAcceptedResponseSchema,
        },
      },
    },
    "201": {
      description: "Test report created",
      content: {
        "application/json": {
          schema: AcceptedResponseSchema,
        },
      },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "409": conflict,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

export const createTestReportHandler: CreateAPIHandler = ({ post }) => {
  return post("/test-reports", async (req, res) => {
    const { body } = req.ctx;
    const auth = await req.ctx.auth();
    assertAuthAttributes(auth, { sha: body.commit });
    const project = await resolveAuthProject(auth, body.project);
    await assertAuthPrHeadCommit(auth, {
      project,
      prHeadCommit: body.prHeadCommit,
    });

    if (
      !config.get("testReports.enabled") ||
      auth.source === "github-actions-tokenless"
    ) {
      res.status(200).send({ accepted: false });
      return;
    }

    const testRun = await getOrCreateTestRun({
      project,
      data: getTestRunInput(body, auth, body.parallel ?? null),
    });
    assertAuthCanWriteUpload(auth, {
      commit: testRun.commit,
      authSource: testRun.authSource,
      noun: "test run",
    });
    const shard = await getOrCreateTestRunShard({
      testRun,
      index: body.parallel?.index ?? 1,
      sha256: body.report.sha256,
    });

    const upload = await signReportUpload({
      projectId: project.id,
      shardId: shard.id,
      sha256: shard.sha256,
      size: body.report.size,
    });

    res.status(201).send({
      accepted: true,
      testReport: serializeTestReport(shard),
      upload,
    });
  });
};

export const finalizeTestReportOperation = {
  operationId: "finalizeTestReport",
  summary: "Finalize a test report",
  description:
    "Mark a test report as uploaded. Argos then reads it in the background. Finalizing it again changes nothing.",
  tags: ["Test reports"],
  security: projectTokenAuth(["builds:write"]),
  requestParams: {
    path: z.object({
      testReportId: z.string().meta({ description: "The test report ID" }),
    }),
  },
  responses: {
    "202": {
      description: "Test report finalized",
      content: {
        "application/json": {
          schema: z.object({ testReport: TestReportSchema }),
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

export const finalizeTestReportHandler: CreateAPIHandler = ({ post }) => {
  return post("/test-reports/{testReportId}/finalize", async (req, res) => {
    const { testReportId } = req.ctx.params;
    const [auth, shard] = await Promise.all([
      req.ctx.auth(),
      isValidPgBigInt(testReportId)
        ? TestRunShard.query()
            .findById(testReportId)
            .withGraphFetched("testRun")
        : null,
    ]);
    if (!shard || !findAuthProject(auth, shard.testRun.projectId)) {
      throw boom(404, "Test report not found");
    }
    const { testRun } = shard;
    assertAuthCanWriteUpload(auth, {
      commit: testRun.commit,
      authSource: testRun.authSource,
      noun: "test run",
    });

    if (shard.finalizedAt) {
      res.status(202).send({ testReport: serializeTestReport(shard) });
      return;
    }

    const uploaded = await checkReportUploaded({
      projectId: testRun.projectId,
      shardId: shard.id,
      sha256: shard.sha256,
    });
    if (!uploaded) {
      throw boom(
        400,
        "The test report is not uploaded. Upload it with the `upload` that creating it returned, then finalize it.",
      );
    }

    const [finalized] = await TestRunShard.query()
      .patch({ finalizedAt: new Date().toISOString() })
      .where("id", shard.id)
      .whereNull("finalizedAt")
      .returning("*");
    // Undefined when another request finalized it in between: that one queued
    // the job.
    if (finalized) {
      await testReportJob.push(finalized.id);
    }

    res.status(202).send({
      testReport: serializeTestReport(
        finalized ?? (await shard.$query().throwIfNotFound()),
      ),
    });
  });
};

const DurationsRequestBodySchema = TestRunBodySchema.extend({
  parallel: z.object({
    nonce: ParallelNonceSchema.meta({
      description:
        "The `parallel.nonce` the shards send with their test reports: shared by every shard of the run, and unique to it.",
    }),
    total: ParallelTotalSchema,
  }),
  kind: z.enum(["file", "test"]).default("file").meta({
    description:
      "`file` for the duration of each file, `test` for each test, as Playwright's `fullyParallel` needs. Defaults to `file`.",
  }),
});

const DurationsResponseSchema = z.object({
  durations: z.record(z.string(), z.number().int()).nullable().meta({
    description:
      "The expected duration of each file or test in milliseconds, keyed by the hex SHA-256 of `JSON.stringify([variant, file, titlePath])`, as test reports name them (`variant` is null without one, a file's `titlePath` is empty). It is the mean of the runs that passed on their first attempt over the 14 days before the run's first shard asked. A test missing from it has no such run: count it as the median. `null` when Argos doesn't serve durations: keep the runner's own sharding.",
  }),
});

export const getTestDurationsOperation = {
  operationId: "getTestDurations",
  summary: "Get test durations",
  description:
    "Get the expected duration of each file or test of a project, to split a run's shards by duration.\n\nThe first shard's request creates the run its test reports join (same `name` and `parallel.nonce`) and pins the day it was planned. Every shard reads the full days before that day, which no longer change, so all shards get the same durations and compute the same split.\n\nArgos doesn't serve durations to tokenless authentication: they name the tests of a project that may be private.",
  tags: ["Test reports"],
  security: projectTokenAuth(["builds:write"]),
  requestBody: {
    content: {
      "application/json": {
        schema: DurationsRequestBodySchema,
      },
    },
  },
  responses: {
    "200": {
      description: "Test durations",
      content: {
        "application/json": {
          schema: DurationsResponseSchema,
        },
      },
    },
    "400": invalidParameters,
    "401": unauthorized,
    "403": forbidden,
    "409": conflict,
    "500": serverError,
  },
} satisfies ZodOpenApiOperationObject;

const gzipAsync = promisify(gzip);

/** Send JSON as it is, gzipped when the client takes it. */
async function sendJson(req: Request, res: Response, json: string) {
  res.status(200).type("json").vary("Accept-Encoding");
  if (req.acceptsEncodings("gzip")) {
    res.set("Content-Encoding", "gzip").end(await gzipAsync(json));
    return;
  }
  res.end(json);
}

export const getTestDurationsHandler: CreateAPIHandler = ({ post }) => {
  return post("/test-runs/durations", async (req, res) => {
    const { body } = req.ctx;
    const auth = await req.ctx.auth();
    assertAuthAttributes(auth, { sha: body.commit });
    const project = await resolveAuthProject(auth, body.project);
    await assertAuthPrHeadCommit(auth, {
      project,
      prHeadCommit: body.prHeadCommit,
    });

    if (
      !config.get("testReports.durationsEnabled") ||
      auth.source === "github-actions-tokenless"
    ) {
      res.status(200).send({ durations: null });
      return;
    }

    const testRun = await getOrCreateTestRun({
      project,
      data: getTestRunInput(body, auth, body.parallel),
      plannedAt: new Date().toISOString(),
    });
    invariant(
      testRun.plannedAt,
      "A test run planned with durations has no `plannedAt`",
    );
    const durations = await getTestDurationsJson({
      projectId: project.id,
      plannedAt: new Date(testRun.plannedAt),
      kind: body.kind,
    });
    await sendJson(req, res, `{"durations":${durations}}`);
  });
};
