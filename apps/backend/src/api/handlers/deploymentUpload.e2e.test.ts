import { randomBytes } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import request from "supertest";
import { test as base, beforeAll, expect } from "vitest";
import z from "zod";

import config from "@/config";
import type { Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import { isMissingObjectError } from "@/storage/checkIfExists";
import { getS3Client, toS3ChecksumSha256 } from "@/storage/s3";
import {
  createUniqueFile,
  postFile,
  uploadFileWithPostUrl,
  uploadFileWithPutUrl,
} from "@/storage/testing";

import { createTestHandlerApp } from "../test-util";
import { createDeployment } from "./createDeployment";
import { finalizeDeployment } from "./finalizeDeployment";

const app = createTestHandlerApp(createDeployment, finalizeDeployment);

type UploadFile = {
  path: string;
  hash: string;
  postUrl: string;
  fields: Record<string, string>;
  uploadUrl: string;
};

async function createDeploymentWith(
  file: ReturnType<typeof createUniqueFile>,
): Promise<{
  deploymentId: string;
  uploadFiles: UploadFile[];
}> {
  const res = await request(app)
    .post("/deployments")
    .set("Authorization", "Bearer the-awesome-token")
    .send({
      commit: "a".repeat(40),
      branch: "main",
      files: [
        {
          path: "index.html",
          hash: file.hash,
          size: file.bytes.length,
          contentType: "text/html",
        },
      ],
    })
    .expect(201);
  return res.body;
}

function finalize(deploymentId: string) {
  return request(app)
    .post(`/deployments/${deploymentId}/finalize`)
    .set("Authorization", "Bearer the-awesome-token");
}

/** The SHA-256 S3 stored for the content of a hash, if it holds any. */
async function getContentChecksum(hash: string): Promise<string | null> {
  try {
    const head = await getS3Client("us-east-1").send(
      new HeadObjectCommand({
        Bucket: config.get("deployments.bucketName"),
        Key: `content/${hash}`,
        ChecksumMode: "ENABLED",
      }),
    );
    return head.ChecksumSHA256 ?? null;
  } catch (error) {
    if (isMissingObjectError(error)) {
      return null;
    }
    throw error;
  }
}

const test = base.extend<{ project: Project }>({
  project: [
    async ({}, use) => {
      await setupDatabase();
      const account = await factory.TeamAccount.create();
      const project = await factory.Project.create({ accountId: account.id });
      await factory.createProjectToken({
        projects: [project],
        token: "the-awesome-token",
      });
      await use(project);
    },
    { auto: true },
  ],
});

beforeAll(() => {
  z.globalRegistry.clear();
});

test("registers content only once it is in the bucket", async () => {
  const file = createUniqueFile();
  const first = await createDeploymentWith(file);

  const refused = await finalize(first.deploymentId).expect(400);
  expect(refused.body.error).toBe(
    "No file was uploaded for index.html. Upload every file in `uploadFiles`, then finalize the deployment.",
  );

  // Content is shared by every project: a registered hash would spare the
  // next deployment its upload, and it would serve a missing file.
  const second = await createDeploymentWith(file);
  expect(second.uploadFiles).toEqual([
    expect.objectContaining({ hash: file.hash }),
  ]);

  const [upload] = first.uploadFiles;
  invariant(upload, "new content gets an upload");
  await uploadFileWithPostUrl(upload, file.bytes, "text/html");
  await finalize(first.deploymentId).expect(200);

  const third = await createDeploymentWith(file);
  expect(third.uploadFiles).toEqual([]);
});

test("S3 refuses a POST whose bytes don't match the hash", async () => {
  const file = createUniqueFile();
  const { uploadFiles } = await createDeploymentWith(file);
  const [upload] = uploadFiles;
  invariant(upload, "new content gets an upload");

  const response = await postFile(upload, randomBytes(64), "text/html");
  expect(response.status).toBe(400);
  expect(await response.text()).toContain("<Code>BadDigest</Code>");
  expect(await getContentChecksum(file.hash)).toBeNull();
});

test("publishes a PUT upload only once its bytes match the hash", async () => {
  const file = createUniqueFile();
  const deployment = await createDeploymentWith(file);
  const [upload] = deployment.uploadFiles;
  invariant(upload, "new content gets an upload");

  // A presigned PUT accepts any bytes, so they never reach the content key
  // unchecked.
  await uploadFileWithPutUrl(upload.uploadUrl, randomBytes(64), "text/html");
  expect(await getContentChecksum(file.hash)).toBeNull();
  const refused = await finalize(deployment.deploymentId).expect(400);
  expect(refused.body.error).toBe(
    "The file uploaded for index.html doesn't match its hash. Upload the file the hash was computed from, then finalize the deployment.",
  );
  expect(await getContentChecksum(file.hash)).toBeNull();

  await uploadFileWithPutUrl(upload.uploadUrl, file.bytes, "text/html");
  await finalize(deployment.deploymentId).expect(200);
  expect(await getContentChecksum(file.hash)).toBe(
    toS3ChecksumSha256(file.hash),
  );

  const next = await createDeploymentWith(file);
  expect(next.uploadFiles).toEqual([]);
});
