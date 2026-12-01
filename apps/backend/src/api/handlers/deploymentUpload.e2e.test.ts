import { createHash, randomBytes } from "node:crypto";
import { invariant } from "@argos/util/invariant";
import request from "supertest";
import { test as base, beforeAll, expect } from "vitest";
import z from "zod";

import type { Project } from "@/database/models";
import { factory, setupDatabase } from "@/database/testing";
import {
  getDeploymentContentSha256,
  MAX_DEPLOYMENT_FILE_MB,
} from "@/deployment/content";
import { toS3ChecksumSha256 } from "@/storage/s3";
import {
  createUniqueFile,
  postFile,
  type PostUploadTarget,
  putFile,
  uploadFileWithPostUrl,
  uploadFileWithPutUrl,
} from "@/storage/testing";

import { createTestHandlerApp } from "../test-util";
import { createDeployment } from "./createDeployment";
import { finalizeDeployment } from "./finalizeDeployment";

const app = createTestHandlerApp(createDeployment, finalizeDeployment);

type UploadFile = PostUploadTarget & { hash: string; uploadUrl: string };

function postDeployment(file: { hash: string; size: number }) {
  return request(app)
    .post("/deployments")
    .set("Authorization", "Bearer the-awesome-token")
    .send({
      commit: "a".repeat(40),
      branch: "main",
      files: [{ path: "index.html", contentType: "text/html", ...file }],
    });
}

async function createDeploymentWith(
  file: ReturnType<typeof createUniqueFile>,
  size = file.bytes.length,
): Promise<{
  deploymentId: string;
  uploadFiles: UploadFile[];
}> {
  const res = await postDeployment({ hash: file.hash, size }).expect(201);
  return res.body;
}

function finalize(deploymentId: string) {
  return request(app)
    .post(`/deployments/${deploymentId}/finalize`)
    .set("Authorization", "Bearer the-awesome-token");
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
});

test("holds each file to the size it declares, up to the limit", async () => {
  const file = createUniqueFile();

  const refused = await postDeployment({
    hash: file.hash,
    size: MAX_DEPLOYMENT_FILE_MB * 1024 * 1024 + 1,
  }).expect(400);
  expect(refused.body.error).toBe(
    "index.html is 101 MB, over the 100 MB limit for a deployment file. Make it smaller or leave it out of the deployment.",
  );

  const { uploadFiles } = await createDeploymentWith(
    file,
    file.bytes.length - 1,
  );
  const [upload] = uploadFiles;
  invariant(upload, "new content gets an upload");

  const posted = await postFile(upload, file.bytes, "text/html");
  expect(posted.status).toBe(400);
  expect(await posted.text()).toContain("<Code>EntityTooLarge</Code>");

  const put = await putFile(upload.uploadUrl, file.bytes, "text/html");
  expect(put.status).toBe(403);
  expect(await put.text()).toContain("<Code>SignatureDoesNotMatch</Code>");
});

test("publishes a PUT upload only once its bytes match the hash", async () => {
  const file = createUniqueFile();
  const deployment = await createDeploymentWith(file);
  const [upload] = deployment.uploadFiles;
  invariant(upload, "new content gets an upload");

  await uploadFileWithPutUrl(upload.uploadUrl, randomBytes(64), "text/html");
  const refused = await finalize(deployment.deploymentId).expect(400);
  expect(refused.body.error).toBe(
    "The file uploaded for index.html doesn't match its hash. Upload the file the hash was computed from, then finalize the deployment.",
  );
  expect(await getDeploymentContentSha256(file.hash)).toBeNull();

  await uploadFileWithPutUrl(upload.uploadUrl, file.bytes, "text/html");
  await finalize(deployment.deploymentId).expect(200);
  expect(await getDeploymentContentSha256(file.hash)).toBe(
    toS3ChecksumSha256(file.hash),
  );

  const next = await createDeploymentWith(file);
  expect(next.uploadFiles).toEqual([]);
});

test("deploys an empty file", async () => {
  const file = {
    bytes: Buffer.alloc(0),
    hash: createHash("sha256").digest("hex"),
  };
  const deployment = await createDeploymentWith(file);
  const [upload] = deployment.uploadFiles;
  invariant(upload, "new content gets an upload");

  // Every empty file has the same hash, so an earlier run may have stored it
  // already: the POST is what this run checks.
  await uploadFileWithPostUrl(upload, file.bytes, "text/html");
  await finalize(deployment.deploymentId).expect(200);
});
