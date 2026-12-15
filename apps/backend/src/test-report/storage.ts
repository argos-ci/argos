import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { GetObjectCommand } from "@aws-sdk/client-s3";

import config from "@/config";
import { UnretryableError } from "@/job-core/error";
import { checkIfExists } from "@/storage/checkIfExists";
import { signChecksumPost } from "@/storage/checksum-post";
import { deleteObjects } from "@/storage/delete-objects";
import { getS3Client } from "@/storage/s3";

import { CtrfReportSchema, type CtrfReport } from "./ctrf";

const gunzipAsync = promisify(gunzip);

/**
 * Largest gzipped report S3 accepts, through the upload policy. A report
 * gzips about tenfold, so this one gunzips to about the largest Argos reads.
 */
export const MAX_REPORT_BYTES = 20 * 1024 * 1024;

/**
 * Largest report once gunzipped. Parsing holds it in memory several times
 * over, and a report of the largest suites is a few tens of megabytes.
 */
const MAX_REPORT_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;

const REPORT_CONTENT_TYPE = "application/gzip";

/** Set by the infra test reports stack. */
const TEST_REPORTS_REGION = "us-east-1";

function getTestReportsS3() {
  return { s3: getS3Client(TEST_REPORTS_REGION), Bucket: getBucket() };
}

function getBucket() {
  return config.get("testReports.bucketName");
}

/** Where a shard's report is: its project, the shard, and the file's hash. */
type ReportLocation = { projectId: string; shardId: string; sha256: string };

/**
 * One object per shard, under its project, so a project's go together. Ids
 * restart with each database (CI, `db:reset`) while the development bucket
 * keeps every file: the hash keeps a shard from finding another one's file.
 */
function getReportKey(input: ReportLocation): string {
  return `${input.projectId}/${input.shardId}/${input.sha256}.json.gz`;
}

/**
 * Where the uploader sends a report: S3 refuses any other bytes than the ones
 * `sha256` and `size` describe.
 */
export async function signReportUpload(
  input: ReportLocation & { size: number },
) {
  const { s3, Bucket } = getTestReportsS3();
  const { url, fields } = await signChecksumPost({
    s3,
    Bucket,
    Key: getReportKey(input),
    sha256: input.sha256,
    contentType: REPORT_CONTENT_TYPE,
    minBytes: input.size,
    maxBytes: input.size,
  });
  return { postUrl: url, fields };
}

export function checkReportUploaded(input: ReportLocation): Promise<boolean> {
  return checkIfExists({ ...getTestReportsS3(), Key: getReportKey(input) });
}

/**
 * Read and check a report. One that can't be read never will be, so it fails
 * without a retry.
 */
export async function readReport(input: ReportLocation): Promise<CtrfReport> {
  const { s3, Bucket } = getTestReportsS3();
  const object = await s3.send(
    new GetObjectCommand({ Bucket, Key: getReportKey(input) }),
  );
  if (!object.Body) {
    throw new Error("The test report has no body");
  }
  const gzipped = await object.Body.transformToByteArray();
  let json: string;
  try {
    const buffer = await gunzipAsync(gzipped, {
      maxOutputLength: MAX_REPORT_UNCOMPRESSED_BYTES,
    });
    json = buffer.toString("utf8");
  } catch (error) {
    throw new UnretryableError(
      checkIsBufferTooLarge(error)
        ? `The test report is over ${MAX_REPORT_UNCOMPRESSED_BYTES / 1024 / 1024} MB once gunzipped`
        : "The test report is not a readable gzip file",
      { cause: error },
    );
  }
  return parseReport(json);
}

function checkIsBufferTooLarge(error: unknown): boolean {
  return (
    error instanceof RangeError &&
    "code" in error &&
    error.code === "ERR_BUFFER_TOO_LARGE"
  );
}

function parseReport(json: string): CtrfReport {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch (error) {
    throw new UnretryableError("The test report is not valid JSON", {
      cause: error,
    });
  }
  const result = CtrfReportSchema.safeParse(data);
  if (!result.success) {
    throw new UnretryableError(
      `The test report is not a supported CTRF report: ${result.error.message}`,
    );
  }
  return result.data;
}

/** Delete the reports of a project's shards. */
export async function deleteReports(input: {
  projectId: string;
  shards: { id: string; sha256: string }[];
}): Promise<void> {
  const errors = await deleteObjects({
    ...getTestReportsS3(),
    keys: input.shards.map((shard) =>
      getReportKey({
        projectId: input.projectId,
        shardId: shard.id,
        sha256: shard.sha256,
      }),
    ),
  });
  if (errors.length > 0) {
    throw new Error(`Failed to delete ${errors.length} test reports`);
  }
}
